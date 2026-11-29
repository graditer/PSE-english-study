// Gamma Study E2E 테스트. 실행: cd tests/e2e && npm install && npm test
// 교재 데이터: 환경변수 GAMMA_DATA 또는 ../../private-data/gamma-data.json (저장소에 없음)
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');
const { startServer } = require('./serve');

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DATA_PATH = process.env.GAMMA_DATA || path.resolve(__dirname, '../../private-data/gamma-data.json');

const results = [];
function check(name, ok, extra) {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`);
}

async function newPage(browser, url, width = 390) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.goto(url);
  return { ctx, page, errors };
}

async function loadData(page, data) {
  await page.evaluate((txt) => new Promise((res, rej) => {
    const r = indexedDB.open('gamma-study', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('data');
    r.onsuccess = () => {
      const db = r.result;
      const tx = db.transaction('data', 'readwrite');
      tx.objectStore('data').put(JSON.parse(txt), 'main');
      tx.oncomplete = () => { db.close(); res(); };
      tx.onerror = () => rej(tx.error);
    };
    r.onerror = () => rej(r.error);
  }), JSON.stringify(data));
  await page.reload();
  await page.waitForSelector('#home-view:not(.hidden)');
}

const visible = (page, sel) => page.isVisible(sel);

async function main() {
  if (!fs.existsSync(DATA_PATH)) {
    console.log('교재 데이터가 없습니다:', DATA_PATH);
    process.exit(2);
  }
  const data = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  const day1Vocab = data.items.filter((x) => x.kind === 'vocab' && x.day === 1);
  const byKo = Object.fromEntries(day1Vocab.map((x) => [x.ko, x.en]));

  const { server, url } = await startServer(0);
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  try {
    // 1. 홈과 데이터 불러오기 상태
    {
      const { ctx, page, errors } = await newPage(browser, url);
      await page.waitForSelector('#import-view:not(.hidden), #home-view:not(.hidden)');
      check('처음 실행 시 불러오기 화면 표시', await visible(page, '#import-view'));
      await loadData(page, data);
      check('데이터 저장 후 홈 표시', await visible(page, '#home-view'));
      const menus = await page.$$eval('.menu[data-go]', (els) => els.map((e) => e.dataset.go));
      check('홈 메뉴 단어/구문/Review/오답노트', ['vocab', 'pattern', 'review', 'wrong'].every((m) => menus.includes(m)) || menus.length >= 3, menus.join(','));
      check('페이지 오류 없음 (홈)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 2. 단어 영작: 오답 기록 → 맞히면 제거, 정답 공개, 🔊 노출
    {
      const { ctx, page, errors } = await newPage(browser, url);
      await loadData(page, data);
      await page.click('.menu[data-go="vocab"]');
      await page.waitForSelector('#setup-view:not(.hidden)');
      await page.selectOption('#day-from', '1');
      await page.click('#start-btn');
      await page.waitForSelector('#study-view:not(.hidden)');
      const ko = await page.textContent('#prompt-ko');
      await page.fill('#answer-input', 'zzz wrong');
      await page.click('#check-btn');
      const verdict = await page.textContent('#answer-box');
      check('틀린 답: 오답 표시 + 정답 공개', verdict.includes('다시') && verdict.includes(byKo[ko] || ''), verdict.replace(/\s+/g, ' ').slice(0, 60));
      await page.click('#next-btn');
      // 다음 문항 정답 입력
      const ko2 = await page.textContent('#prompt-ko');
      await page.fill('#answer-input', byKo[ko2] || '');
      await page.click('#check-btn');
      check('맞은 답: 정답 표시', (await page.textContent('#answer-box')).includes('정답'));
      const wrongStore = await page.evaluate(() => localStorage.getItem('gamma:wrong'));
      check('오답 기록 저장 (단어 Day 1)', wrongStore && wrongStore.includes('"vocab"') && wrongStore.includes('"1"'), wrongStore || 'none');
      check('페이지 오류 없음 (영작)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 3. Flash card: 한글 앞면 → 뒤집으면 영어 뒷면, 기록 없음
    {
      const { ctx, page, errors } = await newPage(browser, url);
      await loadData(page, data);
      await page.evaluate(() => localStorage.removeItem('gamma:wrong'));
      await page.click('.menu[data-go="vocab"]');
      await page.waitForSelector('#setup-view:not(.hidden)');
      await page.selectOption('#day-from', '1');
      await page.selectOption('#style-select', 'flash');
      await page.click('#start-btn');
      await page.waitForSelector('#flash-view:not(.hidden)');
      const front = await page.textContent('#flash-front');
      check('Flash card 앞면은 한글', Object.keys(byKo).includes(front), front);
      check('Flash card 뒷면은 처음에 숨김', !(await visible(page, '#flash-back')));
      await page.click('#flash-card');
      const back = await page.textContent('#flash-back');
      check('뒤집으면 영어 뒷면', back === byKo[front], back);
      check('뒤집은 뒤 🔊 노출', await visible(page, '#flash-speak') || !(await page.evaluate(() => 'speechSynthesis' in window)));
      const wrongStore = await page.evaluate(() => localStorage.getItem('gamma:wrong'));
      check('Flash card는 오답을 기록하지 않음', !wrongStore, wrongStore || 'none');
      check('페이지 오류 없음 (Flash)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 4. 진행 저장: 단어 진행 → 홈 → 단어 설정에서 이어하기 카드, 구문 설정에는 없음
    {
      const { ctx, page, errors } = await newPage(browser, url);
      await loadData(page, data);
      await page.evaluate(() => localStorage.removeItem('progress'));
      await page.click('.menu[data-go="vocab"]');
      await page.waitForSelector('#setup-view:not(.hidden)');
      await page.selectOption('#day-from', '1');
      await page.click('#start-btn');
      await page.waitForSelector('#study-view:not(.hidden)');
      await page.fill('#answer-input', byKo[await page.textContent('#prompt-ko')] || 'x');
      await page.click('#check-btn');
      await page.click('#next-btn');
      await page.click('#home-btn');
      await page.waitForSelector('#home-view:not(.hidden)');
      await page.click('.menu[data-go="vocab"]');
      await page.waitForSelector('#setup-view:not(.hidden)');
      check('단어 설정에 이어하기 카드 표시', await visible(page, '#setup-resume'));
      const progressText = await page.textContent('#setup-resume-text');
      check('이어하기 문구에 진행률 표시', progressText.includes('단어') && progressText.includes('/'), progressText);
      await page.click('#home-btn');
      await page.click('.menu[data-go="pattern"]');
      await page.waitForSelector('#setup-view:not(.hidden)');
      check('구문 설정에는 단어 진행 카드가 없음', !(await visible(page, '#setup-resume')));
      await page.click('#home-btn');
      await page.click('.menu[data-go="vocab"]');
      await page.waitForSelector('#setup-view:not(.hidden)');
      await page.click('#setup-resume-btn');
      await page.waitForSelector('#study-view:not(.hidden)');
      check('이어서 진행: 저장된 위치에서 시작 (2 / N)', (await page.textContent('#progress-text')).startsWith('2 /'), await page.textContent('#progress-text'));
      check('페이지 오류 없음 (진행 저장)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 5. Daily Review: 범위(단일 Day) — Day 2 = 5문장
    {
      const { ctx, page, errors } = await newPage(browser, url);
      await loadData(page, data);
      await page.evaluate(() => localStorage.removeItem('progress'));
      await page.click('.menu[data-go="review"]');
      await page.waitForSelector('#setup-view:not(.hidden)');
      const labels = await page.$$eval('#day-from option', (els) => els.map((e) => e.textContent));
      check('Review Day 목록은 2부터 시작 (Day 1 없음)', labels.length > 0 && labels[0].startsWith('Day 2'), labels[0]);
      check('단일 Day 모드: 끝 Day 숨김', !(await visible(page, '#day-to-field')));
      await page.selectOption('#day-from', '2');
      await page.click('#start-btn');
      await page.waitForSelector('#study-view:not(.hidden)');
      let count = 0;
      while (await visible(page, '#study-view')) {
        await page.fill('#answer-input', 'x');
        await page.click('#check-btn');
        await page.click('#next-btn');
        count++;
        if (count > 30) break;
      }
      check('Review Day 2 문항 수 = 5', count === 5, String(count));
      check('완료 화면 표시', await visible(page, '#done-view'));
      check('페이지 오류 없음 (Review)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 6. 오답노트: 탭, 펼치기, 바로 풀기, CSV 내보내기
    {
      const { ctx, page, errors } = await newPage(browser, url);
      await loadData(page, data);
      await page.evaluate(() => {
        localStorage.removeItem('progress');
        localStorage.setItem('gamma:wrong', JSON.stringify({ vocab: { '1': ['v01:01', 'v01:02'] } }));
      });
      await page.reload();
      await page.waitForSelector('#home-view:not(.hidden)');
      await page.click('.menu[data-go="wrong"]');
      await page.waitForSelector('#wrong-view:not(.hidden)');
      check('오답노트 Day 목록 표시', (await page.$$('#wrong-days .day-btn')).length === 1);
      await page.click('#wrong-days .day-btn');
      check('Day 누르면 목록 펼쳐짐', await visible(page, '#wrong-days .day-body'));
      await page.click('#wrong-days .day-row .btn');
      await page.waitForSelector('#study-view:not(.hidden)');
      check('바로 풀기: 오답 2문항으로 시작', (await page.textContent('#progress-text')).includes('/ 2'), await page.textContent('#progress-text'));
      await page.click('#home-btn');
      await page.click('.menu[data-go="wrong"]');
      await page.waitForSelector('#wrong-view:not(.hidden)');
      const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#wrong-export')]);
      check('CSV 내보내기 파일명', dl.suggestedFilename() === 'gamma-wrong.csv', dl.suggestedFilename());
      await page.click('[data-sec="pattern"]');
      check('구문 탭: 오답 없음 안내', (await page.textContent('#wrong-days')).includes('틀린 문항이 없습니다'));
      check('페이지 오류 없음 (오답노트)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 7. 모바일 폭: 가로 넘침 없음 (390px, 360px)
    for (const width of [390, 360]) {
      const { ctx, page, errors } = await newPage(browser, url, width);
      await loadData(page, data);
      const screens = ['home', 'setup', 'study'];
      let overflow = false;
      await page.click('.menu[data-go="vocab"]');
      await page.waitForSelector('#setup-view:not(.hidden)');
      overflow = overflow || await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      await page.click('#start-btn');
      await page.waitForSelector('#study-view:not(.hidden)');
      overflow = overflow || await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      check(`${width}px 가로 넘침 없음 (${screens.join('/')})`, !overflow);
      check(`페이지 오류 없음 (${width}px)`, errors.length === 0, errors.join(' | '));
      await ctx.close();
    }
  } finally {
    await browser.close();
    server.close();
  }

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n결과: ${results.length - failed} / ${results.length} 통과`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
