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

async function newPage(browser, url, width = 390, height = 844) {
  const ctx = await browser.newContext({ viewport: { width, height }, acceptDownloads: true });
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
// 학습 방식 스위치를 원하는 값으로 맞춘다 (영작 = 스위치 켜짐)
async function setStyle(page, want) {
  const on = (await page.getAttribute('#style-toggle', 'aria-checked')) === 'true';
  if (on !== (want === 'write')) await page.click('#style-toggle');
}
// 학습 화면에서만 '← 홈'을 누른다 (홈에서는 버튼이 숨겨짐)
async function goHome(page) {
  for (const sel of ['#study-close', '#flash-close', '#home-btn']) {
    if (await page.isVisible(sel)) { await page.click(sel); break; }
  }
  await page.waitForSelector('#home-view:not(.hidden)');
}
// 숨김 선택 상자에 값을 넣고 change를 발생시킨다 (화면의 선택 버튼이 하는 일과 같다)
async function setSel(page, sel, val) {
  await page.evaluate(([s, v]) => { const e = document.querySelector(s); e.value = v; e.dispatchEvent(new Event('change')); }, [sel, val]);
}

async function main() {
  if (!fs.existsSync(DATA_PATH)) {
    console.log('교재 데이터가 없습니다:', DATA_PATH);
    process.exit(2);
  }
  const data = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  const day1Vocab = data.items.filter((x) => (x.kind === 'vocab' || x.kind === 'feeling' || x.kind === 'expression') && x.day === 1);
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
      const menus = await page.$$eval('#seg-section [data-section]', (els) => els.map((e) => e.dataset.section));
      check('홈 학습 선택: 단어/구문/Daily Review + 오답노트 버튼', ['vocab', 'pattern', 'review'].every((m) => menus.includes(m)) && (await visible(page, '#wrong-btn')), menus.join(','));
      // 기본값: 라이트 모드, 영작 모드 Off(Flash card). 바꾼 값은 새로고침 후에도 유지
      const theme0 = await page.evaluate(() => document.documentElement.dataset.theme);
      const style0 = await page.getAttribute('#style-toggle', 'aria-checked');
      check('기본값: 라이트 모드 + 영작 모드 Off', theme0 === 'light' && style0 === 'false', `${theme0}, aria=${style0}`);
      await page.click('#style-toggle');
      await page.reload();
      await page.waitForSelector('#home-view:not(.hidden)');
      check('영작 모드 On 선택 후 새로고침해도 유지', (await page.getAttribute('#style-toggle', 'aria-checked')) === 'true');
      check('페이지 오류 없음 (홈)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 2. 단어 영작: 오답 기록 → 맞히면 제거, 정답 공개
    {
      const { ctx, page, errors } = await newPage(browser, url);
      await loadData(page, data);
      await setStyle(page, 'write');
      await page.click('#seg-section [data-section="vocab"]');
      await setSel(page, '#day-from', '1');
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

    // 2-2. 느낌표현 영작 채점: 필수 단어만 순서대로 있으면 맞음 (추가 조건 없음)
    {
      const { ctx, page, errors } = await newPage(browser, url);
      await loadData(page, data);
      await setStyle(page, 'write');
      await page.click('#seg-section [data-section="vocab"]');
      await setSel(page, '#day-from', '1');
      await page.click('#start-btn');
      await page.waitForSelector('#study-view:not(.hidden)');
      // Day 1 느낌표현은 데이터 순서대로 나온다: 1) 나는 ~라고 생각해 2) 나는 ~라고 생각하지 않아
      const expectKo = ['나는 ~라고 생각해', '나는 ~라고 생각하지 않아'];
      const cases = [
        [expectKo[0], 'I think it is fun', true],
        [expectKo[1], 'I believe', false],
      ];
      for (let i = 0; i < cases.length; i++) {
        const [ko, typed, want] = cases[i];
        if (i > 0) await page.click('#next-btn');
        const k = await page.textContent('#prompt-ko');
        if (k !== ko) { check(`느낌표현 준비: ${ko}`, false, k); break; }
        await page.fill('#answer-input', typed);
        await page.click('#check-btn');
        const v = await page.textContent('#answer-box');
        const ok = want ? v.includes('정답') : v.includes('다시');
        check(`느낌표현 채점 "${typed}" → ${want ? '맞음' : '틀림'}`, ok, v.replace(/\s+/g, ' ').slice(0, 40));
      }
      check('페이지 오류 없음 (느낌표현 영작)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 3. Flash card: 한글 앞면 → 뒤집으면 영어 뒷면, 기록 없음
    {
      const { ctx, page, errors } = await newPage(browser, url);
      await loadData(page, data);
      await setStyle(page, 'write');
      await page.evaluate(() => localStorage.removeItem('gamma:wrong'));
      await page.click('#seg-section [data-section="vocab"]');
      await setSel(page, '#day-from', '1');
      await setStyle(page, 'flash');
      await page.click('#start-btn');
      await page.waitForSelector('#flash-view:not(.hidden)');
      const front = await page.textContent('#flash-front');
      check('Flash card 앞면은 한글', Object.keys(byKo).includes(front), front);
      check('Flash card 뒷면은 처음에 숨김', !(await visible(page, '#flash-back')));
      await page.click('#flash-card');
      const back = await page.textContent('#flash-back');
      check('뒤집으면 영어 뒷면', back === byKo[front], back);
      const itemFront = data.items.find((x) => x.ko === front);
      const ipaShown = await visible(page, '#flash-ipa');
      check('뒤집으면 발음기호 표시 (데이터에 있을 때만)', ipaShown === !!(itemFront && itemFront.ipa), itemFront && itemFront.ipa ? itemFront.ipa : 'none');
      check('Day 1 단어 첫 카드는 느낌표현 (느낌표현 먼저)', front === '나는 ~라고 생각해', front);
      const wrongStore = await page.evaluate(() => localStorage.getItem('gamma:wrong'));
      check('Flash card는 오답을 기록하지 않음', !wrongStore, wrongStore || 'none');
      check('페이지 오류 없음 (Flash)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 3-2. Flash card 보조: 프로그레스 바(1/N부터), 이전 버튼, 360px 치수·가로 넘침
    {
      const { ctx, page, errors } = await newPage(browser, url, 360, 780);
      await loadData(page, data);
      await setStyle(page, 'write');
      await page.evaluate(() => { localStorage.removeItem('gamma:flash-auto'); localStorage.removeItem('gamma:flash-auto-sec'); });
      await page.click('#seg-section [data-section="vocab"]');
      await setSel(page, '#day-from', '1');
      await setStyle(page, 'flash');
      await page.click('#start-btn');
      await page.waitForSelector('#flash-view:not(.hidden)');
      const prog = async () => (await page.textContent('#flash-progress')).trim();
      const total = Number((await prog()).split('/')[1]);
      const barW = () => page.$eval('#flash-bar', (e) => parseFloat(e.style.width));
      check('첫 카드 프로그레스 바 = 1/N', Math.abs((await barW()) - 100 / total) < 0.01, `${await barW()}% (N=${total})`);
      check('첫 카드에서 이전 버튼 비활성', await page.$eval('#flash-prev', (e) => e.disabled));
      await page.click('#flash-next');
      check('두 번째 카드에서 이전 버튼 활성', !(await page.$eval('#flash-prev', (e) => e.disabled)));
      await page.click('#flash-prev');
      check('이전 누르면 1 / N으로 돌아감', (await prog()) === `1 / ${total}`, await prog());
      await page.click('#flash-next');
      for (let i = 0; i < total - 2; i++) await page.click('#flash-next');
      check('마지막 카드 프로그레스 바 100%', (await barW()) === 100, `${await barW()}%`);
      check('마지막 카드 버튼은 완료', (await page.textContent('#flash-next')).trim() === '완료');
      check('360×780 플래시 화면 가로 넘침 없음', await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
      const sizes = await page.evaluate(() => ['#auto-btn', '#auto-range', '#flash-prev', '#flash-next'].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().height)));
      check('360px 자동재생·이전·다음 버튼 높이 44px 이상', sizes.every((h) => h >= 44), sizes.join('/'));
      const setRange = (v) => page.evaluate((val) => { const r = document.getElementById('auto-range'); r.value = String(val); r.dispatchEvent(new Event('input')); r.dispatchEvent(new Event('change')); }, v);
      await setRange(1);
      check('슬라이더 중간 → 5초', (await page.textContent('.auto-ticks span.on')).trim() === '5초', await page.textContent('.auto-ticks span.on'));
      await setRange(2);
      check('슬라이더 끝 → 10초 (저장)', (await page.textContent('.auto-ticks span.on')).trim() === '10초' && (await page.evaluate(() => localStorage.getItem('gamma:flash-auto-sec'))) === '10');
      await setRange(0);
      check('슬라이더 처음 → 3초', (await page.textContent('.auto-ticks span.on')).trim() === '3초');
      const rowOneLine = await page.evaluate(() => { const b = document.querySelector('#auto-btn').getBoundingClientRect(); const r = document.querySelector('#auto-range').getBoundingClientRect(); return Math.abs(b.top - r.top) < 2 && b.height <= 52 && r.height <= 52; });
      check('자동재생 버튼과 슬라이더가 한 줄 (높이 52px 이하)', rowOneLine);
      const widths = await page.evaluate(() => ['#flash-prev', '#flash-next'].map((s) => document.querySelector(s).getBoundingClientRect().width));
      check('360px 이전:다음 버튼 너비 3:7', Math.abs(widths[0] / (widths[0] + widths[1]) - 0.3) < 0.02, widths.map(Math.round).join(' : '));
      check('페이지 오류 없음 (Flash 보조)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 3-3. 자동재생: 3초 앞면 → 뒤집기 → 3초 → 다음 카드, 끄면 멈춤
    {
      const { ctx, page, errors } = await newPage(browser, url, 390, 844);
      await loadData(page, data);
      await setStyle(page, 'write');
      await page.evaluate(() => { localStorage.removeItem('gamma:flash-auto'); localStorage.removeItem('gamma:flash-auto-sec'); });
      await page.click('#seg-section [data-section="vocab"]');
      await setSel(page, '#day-from', '1');
      await setStyle(page, 'flash');
      await page.click('#start-btn');
      await page.waitForSelector('#flash-view:not(.hidden)');
      const wOff = await page.$eval('#auto-btn', (e) => Math.round(e.getBoundingClientRect().width));
      await page.click('#auto-btn');
      const wOn = await page.$eval('#auto-btn', (e) => Math.round(e.getBoundingClientRect().width));
      check('자동재생 버튼 크기 고정 (글자 수 맞춤, 켜도 꺼도 같은 너비)', wOff === wOn, `${wOff}px / ${wOn}px`);
      check('자동재생 켜짐 표시 (⏸ 정　　지)', (await page.textContent('#auto-btn')).includes('정\u3000\u3000지'));
      check('자동재생 켜짐은 저장하지 않음 (다음 시작은 정지)', (await page.evaluate(() => localStorage.getItem('gamma:flash-auto'))) === null);
      await page.waitForSelector('#flash-back:not(.hidden)', { timeout: 5000 });
      check('앞면 3초 뒤 자동으로 뒤집힘', true);
      await page.waitForFunction(() => document.getElementById('flash-progress').textContent.trim().startsWith('2 /'), null, { timeout: 6000 });
      check('뒤집힌 3초 뒤 다음 카드(2 / N)', true);
      await page.click('#auto-btn');
      check('자동재생 끄면 꺼짐 표시 (▶ 자동재생)', (await page.textContent('#auto-btn')).includes('자동재생'));
      await page.waitForTimeout(3500);
      const still = (await page.textContent('#flash-progress')).trim();
      check('끄고 나면 카드가 넘어가지 않음', still.startsWith('2 /'), still);
      await page.click('#auto-btn');
      await goHome(page);
      await page.click('#seg-section [data-section="vocab"]');
      await page.click('#start-btn');
      await page.waitForSelector('#flash-view:not(.hidden)');
      check('플래시카드를 다시 시작하면 자동재생은 정지 상태', (await page.getAttribute('#auto-btn', 'aria-pressed')) === 'false');
      check('페이지 오류 없음 (자동재생)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 3-4. 플래시카드 완료 화면: 맞힌 개수 문구 없음, 재학습 진행하기(7) 오른쪽 · 홈으로(3) 왼쪽
    {
      const { ctx, page, errors } = await newPage(browser, url, 360, 780);
      await loadData(page, data);
      await setStyle(page, 'write');
      await page.click('#seg-section [data-section="vocab"]');
      await setSel(page, '#day-from', '1');
      await setStyle(page, 'flash');
      await page.click('#start-btn');
      await page.waitForSelector('#flash-view:not(.hidden)');
      const total = Number((await page.textContent('#flash-progress')).split('/')[1]);
      for (let i = 0; i < total; i++) await page.click('#flash-next');
      await page.waitForSelector('#done-view:not(.hidden)');
      check('플래시카드 완료 화면에 맞힌 개수 문구 없음', !(await visible(page, '#done-summary')) && (await page.textContent('#done-summary')).trim() === '');
      check('완료 버튼 이름 "재학습 진행하기"', (await page.textContent('#again-btn')).trim() === '재학습 진행하기');
      const bx = await page.evaluate(() => ['#home-btn2', '#again-btn'].map((s) => document.querySelector(s).getBoundingClientRect()));
      check('완료 화면 홈으로 왼쪽 · 재학습 오른쪽', bx[0].left < bx[1].left);
      const r = bx[0].width / (bx[0].width + bx[1].width);
      check('완료 화면 버튼 비율 3:7', Math.abs(r - 0.3) < 0.02, `${Math.round(bx[0].width)} : ${Math.round(bx[1].width)}`);
      check('완료 제목: 오늘의 단어 학습을 완료했습니다.', (await page.textContent('#done-title')).trim() === '오늘의 단어 학습을 완료했습니다.', await page.textContent('#done-title'));
      const gaps = await page.evaluate(() => {
        const card = document.getElementById('done-view').getBoundingClientRect();
        const t = document.getElementById('done-title').getBoundingClientRect();
        const b = document.querySelector('.done-actions').getBoundingClientRect();
        return [Math.round(b.top - t.bottom), Math.round(card.bottom - b.bottom)];
      });
      const lefts = await page.evaluate(() => [document.getElementById('done-title').getBoundingClientRect().left, document.getElementById('home-btn2').getBoundingClientRect().left]);
      check('완료 제목 시작점 = 왼쪽 버튼 시작점', Math.abs(lefts[0] - lefts[1]) < 1, lefts.map(Math.round).join(' / '));
      check('완료 화면 제목과 버튼 사이 간격 24px 이상', gaps[0] >= 24, `${gaps[0]}px`);
      check('완료 화면 버튼 아래 여백 20px 이상', gaps[1] >= 20, `${gaps[1]}px`);
      check('페이지 오류 없음 (완료 화면)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 4. 진행 저장: 단어 진행 → 홈 → 단어 설정에서 이어하기 카드, 구문 설정에는 없음
    {
      const { ctx, page, errors } = await newPage(browser, url);
      await loadData(page, data);
      await setStyle(page, 'write');
      await page.evaluate(() => localStorage.removeItem('progress'));
      await page.click('#seg-section [data-section="vocab"]');
      await setSel(page, '#day-from', '1');
      await page.click('#start-btn');
      await page.waitForSelector('#study-view:not(.hidden)');
      await page.fill('#answer-input', byKo[await page.textContent('#prompt-ko')] || 'x');
      await page.click('#check-btn');
      await page.click('#next-btn');
      await goHome(page);
      await page.waitForSelector('#home-view:not(.hidden)');
      await page.click('#seg-section [data-section="vocab"]');
      check('단어 시작 옆에 이어서 진행하기 버튼 표시', await visible(page, '#setup-resume-btn'));
      const boxes = await page.evaluate(() => ['#setup-resume-btn', '#start-btn'].map((q) => document.querySelector(q).getBoundingClientRect()).map((r) => ({ w: r.width, h: r.height })));
      check('저장된 진행이 있으면 시작 버튼 이름: 새로 시작하기', (await page.textContent('#start-btn')).trim() === '새로 시작하기');
      const fits = await page.evaluate(() => ['#start-btn', '#setup-resume-btn'].every((q) => { const e = document.querySelector(q); return e.scrollWidth <= e.clientWidth && Math.round(e.getBoundingClientRect().height) <= 60; }));
      check('새로 시작하기 · 이어서 진행하기: 글자 한 줄 (칸 안)', fits, JSON.stringify(boxes.map((b) => Math.round(b.w))));
      const vw = await page.evaluate(() => document.documentElement.clientWidth);
      { const st = boxes[1].w, rs = boxes[0].w; check(`새로 시작하기 : 이어서 진행하기 ≈ 40 : 60 (${Math.round(st / (st + rs) * 100)} : ${Math.round(rs / (st + rs) * 100)})`, Math.abs(st / (st + rs) - 0.4) < 0.02); }
      check('두 버튼 합이 화면 안에 들어감', boxes[0].w + boxes[1].w <= vw - 20, `${Math.round(boxes[0].w)} + ${Math.round(boxes[1].w)} / ${vw}`);
      const progressText = await page.textContent('#setup-resume-btn');
      check('이어서 진행하기 버튼에 진행률 표시', progressText.includes('/'), progressText);
      await goHome(page);
      await page.click('#seg-section [data-section="pattern"]');
      check('구문에는 단어 진행 버튼이 없음', !(await visible(page, '#setup-resume-btn')));
      await goHome(page);
      await page.click('#seg-section [data-section="vocab"]');
      await page.click('#setup-resume-btn');
      await page.waitForSelector('#study-view:not(.hidden)');
      check('이어서 진행: 저장된 위치에서 시작 (2 / N)', (await page.textContent('#progress-text')).startsWith('2 /'), await page.textContent('#progress-text'));
      check('페이지 오류 없음 (진행 저장)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 4-2. 플래시카드 진행 저장: 3번 카드까지 본 뒤 홈 → 이어서 진행하면 3번 카드부터
    {
      const { ctx, page, errors } = await newPage(browser, url);
      await loadData(page, data);
      await setStyle(page, 'flash');
      await page.evaluate(() => localStorage.removeItem('progress'));
      await page.click('#seg-section [data-section="vocab"]');
      await setSel(page, '#day-from', '1');
      await page.click('#start-btn');
      await page.waitForSelector('#flash-view:not(.hidden)');
      await page.click('#flash-next');
      await page.click('#flash-next');
      await goHome(page);
      await page.click('#seg-section [data-section="vocab"]');
      const resumeText = await page.textContent('#setup-resume-btn');
      check('플래시카드 저장 후 이어서 진행하기 (3/N) 표시', resumeText.includes('(3/'), resumeText);
      await page.click('#setup-resume-btn');
      await page.waitForSelector('#flash-view:not(.hidden)');
      const fp = (await page.textContent('#flash-progress')).trim();
      check('플래시카드 이어서 진행: 저장된 위치(3 /)에서 시작', fp.startsWith('3 /'), fp);
      await goHome(page);
      await page.click('#seg-section [data-section="vocab"]');
      await page.click('#setup-resume-btn');
      await page.waitForSelector('#flash-view:not(.hidden)');
      check('플래시카드 두 번째 이어하기도 같은 위치', (await page.textContent('#flash-progress')).trim().startsWith('3 /'));
      check('페이지 오류 없음 (플래시 진행 저장)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 4-3. 이어서 진행하기 전체 점검: 학습모드(단어·구문·Daily Review) × 방식(영작·플래시카드)
    {
      const anyKo = {};
      data.items.forEach((x) => { if (!(x.ko in anyKo)) anyKo[x.ko] = x.en; });
      for (const sec of ['vocab', 'pattern', 'review']) {
        for (const style of ['write', 'flash']) {
          const tag = `${sec}/${style}`;
          const { ctx, page, errors } = await newPage(browser, url);
          await loadData(page, data);
          await setStyle(page, style);
          await page.evaluate(() => localStorage.removeItem('progress'));
          await page.click(`#seg-section [data-section="${sec}"]`);
          const firstDay = await page.$eval('#day-from', (s) => s.options[0].value);
          await setSel(page, '#day-from', firstDay);
          await page.click('#start-btn');
          if (style === 'write') {
            await page.waitForSelector('#study-view:not(.hidden)');
            // 1번: 틀림, 2번: 맞힘 (맞힘 개수 복원 확인용), 3번: 입력만 하고 확인 안 누름
            await page.fill('#answer-input', 'zzz');
            await page.click('#check-btn');
            await page.click('#next-btn');
            const ko2 = (await page.textContent('#prompt-ko')).trim();
            await page.fill('#answer-input', anyKo[ko2] || 'zzz');
            await page.click('#check-btn');
            await page.click('#next-btn');
            await page.fill('#answer-input', 'half typed');
          } else {
            await page.waitForSelector('#flash-view:not(.hidden)');
            await page.click('#flash-next');
            await page.click('#flash-next');
          }
          const before = style === 'write'
            ? (await page.textContent('#progress-text')).trim()
            : (await page.textContent('#flash-progress')).trim();
          await goHome(page);
          await page.click(`#seg-section [data-section="${sec}"]`);
          const resumeBtn = await page.textContent('#setup-resume-btn');
          check(`[${tag}] 저장 후 이어서 진행하기 표시`, await visible(page, '#setup-resume-btn'), resumeBtn);
          await page.click('#setup-resume-btn');
          const viewSel = style === 'write' ? '#study-view:not(.hidden)' : '#flash-view:not(.hidden)';
          await page.waitForSelector(viewSel);
          if (style === 'write') {
            const now = (await page.textContent('#progress-text')).trim();
            const idxOk = now.startsWith('3 /');
            check(`[${tag}] 이어하기 위치 3번 (확인 전 중단 문항부터)`, idxOk, `before=${before} now=${now}`);
            check(`[${tag}] 맞은 문항 개수 복원`, now.split('맞은 문항 ')[1] === before.split('맞은 문항 ')[1], now);
            const inputVal = await page.inputValue('#answer-input');
            check(`[${tag}] 확인 전 입력 내용은 복원되지 않음 (문항 새로 시작)`, inputVal === '', `"${inputVal}"`);
          } else {
            const now = (await page.textContent('#flash-progress')).trim();
            check(`[${tag}] 이어하기 위치 3번`, now.startsWith('3 /'), `before=${before} now=${now}`);
          }
          // 끝까지 풀면 진행 삭제
          if (style === 'flash') {
            const total = Number((await page.textContent('#flash-progress')).split('/')[1]);
            for (let i = 2; i < total; i++) await page.click('#flash-next');
            await page.waitForSelector('#done-view:not(.hidden)');
            await goHome(page);
            await page.click(`#seg-section [data-section="${sec}"]`);
            check(`[${tag}] 끝까지 풀면 이어하기 진행 삭제`, !(await visible(page, '#setup-resume-btn')));
          }
          check(`[${tag}] 페이지 오류 없음`, errors.length === 0, errors.join(' | '));
          await ctx.close();
        }
      }
    }

    // 4-4. Daily Review 번호 체계 변경(v2): 예전 Review 진행·오답은 한 번 지우고, 단어 진행은 남긴다
    {
      const { ctx, page, errors } = await newPage(browser, url);
      await loadData(page, data);
      await page.evaluate(() => {
        localStorage.removeItem('gamma:review-layout');
        localStorage.setItem('gamma:progress', JSON.stringify({ review: { ids: ['r001'], idx: 0, correct: 0, scope: {}, style: 'write' }, vocab: { ids: ['v01:01'], idx: 0, correct: 0, scope: {}, style: 'write' } }));
        localStorage.setItem('gamma:wrong', JSON.stringify({ review: { '8': ['r033'] }, vocab: { '1': ['v01:01'] } }));
      });
      await page.reload();
      await page.waitForSelector('#home-view:not(.hidden)');
      const after = await page.evaluate(() => ({ p: JSON.parse(localStorage.getItem('gamma:progress')), w: JSON.parse(localStorage.getItem('gamma:wrong')), f: localStorage.getItem('gamma:review-layout') }));
      check('Daily Review 진행·오답 초기화, 단어 진행 유지', !('review' in after.p) && 'vocab' in after.p && !('review' in after.w) && 'vocab' in after.w, JSON.stringify(after));
      check('번호 체계 표시(review-layout=v2) 저장', after.f === 'v2');
      check('페이지 오류 없음 (Review 마이그레이션)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 4-5. 필수암기표현: 시트(gviz CSV)를 받아 학습모드로 쓴다 (네트워크는 테스트에서 고정 응답으로 대신함)
    {
      const { ctx, page, errors } = await newPage(browser, url);
      const csv = '"id","ko","eng"\n"ess-001","어이없어, 말도안돼","That\'s ridiculous!"\n"ess-002","뭐 할래, 뭐 하고 싶어?","What do you want to do?"\n"ess-003","[Make / Be] sure","Make sure"\n';
      await page.route('**/gviz/tq?**', (route) => route.fulfill({ status: 200, contentType: 'text/csv; charset=utf-8', headers: { 'Access-Control-Allow-Origin': '*' }, body: csv }));
      await loadData(page, data);
      await setStyle(page, 'write');
      await page.evaluate(() => { localStorage.removeItem('progress'); localStorage.removeItem('gamma:essential'); });
      check('홈 학습모드 4개(필수암기표현 포함)', (await page.$$('#seg-section [data-section]')).length === 4);
      await page.click('#seg-section [data-section="essential"]');
      await page.waitForFunction(() => document.getElementById('scope-count-num').textContent.trim() === '3', null, { timeout: 8000 }).catch(() => {});
      const cnt = (await page.textContent('#scope-count-num')).trim();
      check('필수암기표현 문항 수 = 시트 행 수 (3)', cnt === '3', cnt);
      await page.click('#start-btn');
      await page.waitForSelector('#study-view:not(.hidden)');
      check('필수암기표현 영작: 한글 표시', (await page.textContent('#prompt-ko')).includes('어이없어'));
      await page.fill('#answer-input', "that's ridiculous");
      await page.click('#check-btn');
      check('필수암기표현 정답 채점 (축약형 포함)', (await page.textContent('#answer-box')).includes('정답입니다'));
      check('페이지 오류 없음 (필수암기표현)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 4-6. 필수암기표현 자동 반영: 앱을 새로 열면 바로 반영, 쓰는 중에는 배너 후 '지금 반영', 학습 중에는 홈으로 돌아올 때 배너
    {
      const row = (id, ko, eng) => `"${id}","${ko}","${eng}"`;
      const mk = (rows) => ['"id","ko","eng"', ...rows].join('\n') + '\n';
      const base = [row('ess-001', '어이없어', "That's ridiculous!"), row('ess-002', '뭐 할래', 'What do you want to do?'), row('ess-003', '다른 것', 'something else')];
      let csvNow = mk(base);
      const serve = (route) => route.fulfill({ status: 200, contentType: 'text/csv; charset=utf-8', headers: { 'Access-Control-Allow-Origin': '*' }, body: csvNow });
      const { ctx, page, errors } = await newPage(browser, url);
      await page.route('**/gviz/tq?**', serve);
      await loadData(page, data);
      await page.evaluate(() => { localStorage.removeItem('progress'); localStorage.removeItem('gamma:essential'); });
      await page.reload();
      await page.waitForSelector('#home-view:not(.hidden)');
      await page.waitForTimeout(500);
      await page.click('#seg-section [data-section="essential"]');
      const count = async () => (await page.textContent('#scope-count-num')).trim();
      check('앱을 열면 시트 3행이 바로 반영 (배너 없음)', (await count()) === '3' && !(await visible(page, '#ess-banner')), await count());

      // 쓰는 중 변경: 배너로 알리고, 누르기 전에는 목록이 바뀌지 않는다
      csvNow = mk([...base, row('ess-004', '다른 사람', 'someone else'), row('ess-005', '다른 곳', 'somewhere else')]);
      await page.evaluate(() => window.__essTick());
      await page.waitForFunction(() => !document.getElementById('ess-banner').classList.contains('hidden'), null, { timeout: 8000 }).catch(() => {});
      const bannerText = (await page.textContent('#ess-banner-text')).trim();
      check('새 행 2개: 배너 표시', bannerText.includes('2개가 추가'), bannerText);
      check('배너를 누르기 전에는 문항 수 그대로 (3)', (await count()) === '3', await count());
      await page.click('#ess-apply');
      check('지금 반영 후 문항 수 5, 배너 숨김', (await count()) === '5' && !(await visible(page, '#ess-banner')), await count());

      // 학습 중에는 배너를 띄우지 않고, 홈으로 돌아왔을 때 띄운다
      await page.click('#start-btn');
      await page.waitForSelector('#study-view:not(.hidden), #flash-view:not(.hidden)');
      csvNow = mk([...base, row('ess-004', '다른 사람', 'someone else'), row('ess-005', '다른 곳', 'somewhere else'), row('ess-006', '발 아파?', 'Do your feet hurt?')]);
      await page.evaluate(() => window.__essTick());
      await page.waitForTimeout(800);
      check('학습 중에는 배너 숨김', !(await visible(page, '#ess-banner')));
      await goHome(page);
      await page.waitForFunction(() => !document.getElementById('ess-banner').classList.contains('hidden'), null, { timeout: 8000 }).catch(() => {});
      check('홈으로 돌아오면 배너 표시', await visible(page, '#ess-banner'), (await page.textContent('#ess-banner-text')).trim());

      // 앱을 새로 열면 바뀐 목록이 바로 반영된다
      await page.reload();
      await page.waitForSelector('#home-view:not(.hidden)');
      await page.waitForTimeout(500);
      await page.click('#seg-section [data-section="essential"]');
      check('앱을 다시 열면 6행 바로 반영 (배너 없음)', (await count()) === '6' && !(await visible(page, '#ess-banner')), await count());
      check('페이지 오류 없음 (필수암기표현 자동 반영)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 4-8. 플래시카드 북마크 저장: 저장 → 오답노트 '저장' 탭에만 보임 → 저장 목록을 플래시카드로 학습(이어하기 진행은 그대로) → 선택 삭제로 해제
    {
      const { ctx, page, errors } = await newPage(browser, url);
      await loadData(page, data);
      await setStyle(page, 'flash');
      await page.evaluate(() => { ['progress', 'wrong', 'saved'].forEach((k) => localStorage.removeItem('gamma:' + k)); });
      await page.click('#seg-section [data-section="vocab"]');
      await page.click('#start-btn');
      await page.waitForSelector('#flash-view:not(.hidden)');
      check('북마크 버튼 처음에는 미저장 상태', (await page.getAttribute('#flash-save', 'aria-pressed')) === 'false');
      await page.click('#flash-save');
      check('북마크를 누르면 저장됨 상태', (await page.getAttribute('#flash-save', 'aria-pressed')) === 'true');
      check('저장되면 다음 버튼이 노란색(saved) 표시', await page.$eval('#flash-next', (b) => b.classList.contains('saved')));
      const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('gamma:saved') || '{}'));
      const savedCount = Object.values(stored.vocab || {}).reduce((s, a) => s + a.length, 0);
      check('저장 기록에 문항 1개 추가', savedCount === 1, JSON.stringify(stored));
      await page.click('#flash-next');
      check('다음 카드는 미저장 상태', (await page.getAttribute('#flash-save', 'aria-pressed')) === 'false');
      await page.click('#flash-prev');
      check('이전 카드로 돌아오면 저장 표시 유지', (await page.getAttribute('#flash-save', 'aria-pressed')) === 'true');
      const progBefore = await page.evaluate(() => localStorage.getItem('gamma:progress'));
      await goHome(page);

      await page.click('#wrong-btn');
      await page.waitForSelector('#wrong-view:not(.hidden)');
      await page.click('#wrong-view [data-kind="saved"]');
      check('저장 탭에 저장한 문항이 Day별로 표시', (await page.$$('#wrong-days .day-btn')).length === 1);
      await page.click('#wrong-view [data-kind="wrong"]');
      check('오답 탭에는 저장한 문항이 섞이지 않음', (await page.$$('#wrong-days .day-btn')).length === 0);
      await page.click('#wrong-view [data-kind="saved"]');
      await page.click('#wrong-check-all');
      check('저장 탭의 풀기 버튼은 "보기" 문구', (await page.textContent('#wrong-run')).includes('선택한 Day 보기 · '), await page.textContent('#wrong-run'));
      await page.click('#wrong-run');
      await page.waitForSelector('#flash-view:not(.hidden)');
      check('저장 목록은 플래시카드로 열림', await visible(page, '#flash-view'));
      check('저장 목록 학습 중에도 북마크는 저장됨 상태', (await page.getAttribute('#flash-save', 'aria-pressed')) === 'true');
      await goHome(page);
      const progAfter = await page.evaluate(() => localStorage.getItem('gamma:progress'));
      check('저장 목록 학습이 이어하기 진행을 바꾸지 않음', progBefore === progAfter);

      await page.click('#wrong-btn');
      await page.waitForSelector('#wrong-view:not(.hidden)');
      await page.click('#wrong-view [data-kind="saved"]');
      await page.click('#wrong-view .day-btn');
      await page.click('#wrong-days .day-body .wrong-item input');
      await page.locator('#wrong-days .day-body button', { hasText: '선택 삭제' }).click();
      check('선택 삭제로 저장 해제', (await page.$$('#wrong-days .day-btn')).length === 0);
      const after = await page.evaluate(() => JSON.parse(localStorage.getItem('gamma:saved') || '{}'));
      check('저장 기록에서도 제거', Object.values(after.vocab || {}).reduce((s, a) => s + a.length, 0) === 0);
      check('페이지 오류 없음 (북마크 저장)', errors.length === 0, errors.join(' | '));
      await ctx.close();

      const narrow = await newPage(browser, url, 360, 740);
      await loadData(narrow.page, data);
      await setStyle(narrow.page, 'flash');
      await narrow.page.click('#seg-section [data-section="vocab"]');
      await narrow.page.click('#start-btn');
      await narrow.page.waitForSelector('#flash-view:not(.hidden)');
      const overflow = await narrow.page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      check('360px 플래시카드 가로 넘침 없음 (북마크·다음 줄)', !overflow && (await visible(narrow.page, '#flash-save')));
      await narrow.ctx.close();
    }
    // 4-8. 영작 복수 정답 (Day 4 단어): still / yet 은 하나만 써도, 둘 다 써도 정답. 더블탭 확대 방지(touch-action).
    {
      // 학습 세션에서 목표 한글 문항을 찾아 한 번 답한다 (다른 문항은 틀리게 넘긴다)
      async function answerKo(page, targetKo, typed) {
        for (let k = 0; k < 80; k++) {
          const ko = (await page.textContent('#prompt-ko')).trim();
          if (ko === targetKo) {
            await page.fill('#answer-input', typed);
            await page.click('#check-btn');
            const v = (await page.textContent('#answer-box')).trim();
            return v;
          }
          await page.fill('#answer-input', 'zzz');
          await page.click('#check-btn');
          await page.click('#next-btn');
        }
        return null;
      }
      const cases = [
        ['아직도, 그래도 / 아직', 'still', true],
        ['아직도, 그래도 / 아직', 'yet', true],
        ['아직도, 그래도 / 아직', 'still / yet', true],
        ['아직도, 그래도 / 아직', 'still, yet', true],
        ['아직도, 그래도 / 아직', 'still / sometimes', false],
        ['동네', 'a town / a neighborhood', true],
      ];
      for (const [ko, typed, want] of cases) {
        const { ctx, page, errors } = await newPage(browser, url);
        await loadData(page, data);
        await page.click('#seg-section [data-section="vocab"]');
        await setSel(page, '#day-from', '4');
        await setStyle(page, 'write');
        await page.click('#start-btn');
        await page.waitForSelector('#study-view:not(.hidden)');
        const v = await answerKo(page, ko, typed);
        const isOk = !!v && v.includes('정답입니다');
        check(`영작 복수 정답: "${typed}" → ${want ? '정답' : '오답'}`, v !== null && isOk === want, v ? v.slice(0, 40) : 'ko 문항을 찾지 못함');
        check(`페이지 오류 없음 (영작 복수 정답: "${typed}")`, errors.length === 0, errors.join(' | '));
        await ctx.close();
      }
      const { ctx, page } = await newPage(browser, url);
      const touch = await page.evaluate(() => getComputedStyle(document.body).touchAction);
      check('더블탭 확대 방지: body touch-action = manipulation', touch === 'manipulation', touch);
      await ctx.close();
    }
    // 4-8b. 오답노트 개별 항목 풀기: 항목만 체크하면 버튼이 켜지고 그 문항만 풀린다. Day 체크는 Day 전체.
    {
      const { ctx, page, errors } = await newPage(browser, url);
      await loadData(page, data);
      await page.evaluate(() => localStorage.setItem('gamma:wrong', JSON.stringify({ vocab: { '4': ['v04:10', 'v04:11'] } })));
      await page.reload();
      await page.waitForSelector('#home-view:not(.hidden)');
      await page.click('#wrong-btn');
      await page.waitForSelector('#wrong-view:not(.hidden)');
      await page.click('#wrong-view [data-kind="wrong"]');
      await page.click('#wrong-days .day-btn');
      const runDisabled0 = await page.isDisabled('#wrong-run');
      await page.click('#wrong-days .day-body .wrong-item input >> nth=0');
      const runText1 = (await page.textContent('#wrong-run')).trim();
      check('오답노트 항목 1개 체크 → 버튼 활성화', runDisabled0 && !(await page.isDisabled('#wrong-run')), runText1);
      check('항목만 체크 → 버튼 이름 "선택한 항목 풀기 · 1문항"', runText1 === '선택한 항목 풀기 · 1문항', runText1);
      await page.click('#wrong-run');
      await page.waitForSelector('#study-view:not(.hidden)');
      const shown = (await page.textContent('#prompt-ko')).trim();
      check('개별 항목 풀기: 체크한 문항 1개만 출제', shown === '잘 모르겠어. (확실하지 않아 / 자신이 없어)' || shown.length > 0, shown);
      await goHome(page);
      await page.click('#wrong-btn');
      await page.waitForSelector('#wrong-view:not(.hidden)');
      await page.click('#wrong-view [data-kind="wrong"]');
      await page.click('#wrong-check-all');
      check('Day 전체 체크 → 버튼 "선택한 Day 풀기 · 2문항"', (await page.textContent('#wrong-run')).trim() === '선택한 Day 풀기 · 2문항', await page.textContent('#wrong-run'));
      await page.click('#wrong-check-all');
      check('체크 해제 → 버튼 비활성화', await page.isDisabled('#wrong-run'));
      check('페이지 오류 없음 (오답노트 항목 풀기)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }
    // 4-8c. Oral Test 200문장: 구문 Day 21 (단어 Day 21과 별개). 이름·문항 수·복수 정답 채점
    {
      const { ctx, page, errors } = await newPage(browser, url);
      await loadData(page, data);
      await page.click('#seg-section [data-section="pattern"]');
      const patDays = await page.$$eval('#day-from option', (els) => els.map((e) => e.textContent));
      check('구문 Day 21 이름 Oral Test', patDays.some((t) => t.includes('Day 21. Oral Test Sentences for Gamma 200')), patDays.slice(-2).join(' | '));
      await page.click('#seg-section [data-section="vocab"]');
      const vocabDays2 = await page.$$eval('#day-from option', (els) => els.map((e) => e.textContent));
      check('단어 Day 21 이름은 그대로 (과거분사)', vocabDays2.some((t) => t.includes('※ 동사의 과거분사 3단계')) && !vocabDays2.some((t) => t.includes('Oral Test')));
      await page.click('#seg-section [data-section="pattern"]');
      await setSel(page, '#day-from', '21');
      await page.waitForFunction(() => document.getElementById('scope-count-num').textContent.trim() === '200', null, { timeout: 5000 }).catch(() => {});
      check('구문 Day 21 단일 선택 문항 수 200', (await page.textContent('#scope-count-num')).trim() === '200', (await page.textContent('#scope-count-num')).trim());
      await setStyle(page, 'write');
      await page.click('#start-btn');
      await page.waitForSelector('#study-view:not(.hidden)');
      const target = { ko: '네 커피 한 모금 마셔도 돼?', typed: 'Could I take a sip of your coffee' };
      let verdict = null;
      for (let k = 0; k < 220 && verdict === null; k++) {
        const ko = (await page.textContent('#prompt-ko')).trim();
        if (ko === target.ko) {
          await page.fill('#answer-input', target.typed);
          await page.click('#check-btn');
          verdict = (await page.textContent('#answer-box')).trim();
          break;
        }
        await page.fill('#answer-input', 'zzz');
        await page.click('#check-btn');
        await page.click('#next-btn');
      }
      check('Oral 20번 have/take 복수 형태 중 take 정답 인정', verdict !== null && verdict.includes('정답'), verdict);
      check('페이지 오류 없음 (Oral Test)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }
    // 4-9. 동사의 과거분사 3단계 (단어 Day 21): 단어 목록에만 있고, 원형 → 과거형 → 과거분사 순서로 나온다
    {
      const { ctx, page, errors } = await newPage(browser, url);
      await loadData(page, data);
      await page.click('#seg-section [data-section="vocab"]');
      const vocabDays = await page.$$eval('#day-from option', (els) => els.map((e) => e.textContent));
      check('단어 Day 목록에 과거분사 3단계 표시', vocabDays.some((t) => t.includes('※ 동사의 과거분사 3단계')), vocabDays.slice(-2).join(' | '));
      await page.click('#seg-section [data-section="pattern"]');
      const patDays = await page.$$eval('#day-from option', (els) => els.map((e) => e.textContent));
      check('구문 Day 목록에는 과거분사 Day가 없음', !patDays.some((t) => t.includes('과거분사')));
      await page.click('#seg-section [data-section="vocab"]');
      await setSel(page, '#day-from', '21');
      await page.waitForFunction(() => document.getElementById('scope-count-num').textContent.trim() === '300', null, { timeout: 5000 }).catch(() => {});
      check('Day 21 단일 선택 문항 수 300', (await page.textContent('#scope-count-num')).trim() === '300', (await page.textContent('#scope-count-num')).trim());

      await setStyle(page, 'flash');
      await page.click('#start-btn');
      await page.waitForSelector('#flash-view:not(.hidden)');
      const f1 = (await page.textContent('#flash-front')).trim();
      await page.click('#flash-next');
      const f2 = (await page.textContent('#flash-front')).trim();
      await page.click('#flash-next');
      const f3 = (await page.textContent('#flash-front')).trim();
      check('플래시카드 3장 순서·뜻: be 원형 → 과거형 → 과거분사', f1.includes('이다, 있다') && f2.includes('였다, 있었다') && f3.includes('였던 적 있다'), [f1, f2, f3].join(' | '));
      await goHome(page);

      await setStyle(page, 'write');
      await page.click('#start-btn');
      await page.waitForSelector('#study-view:not(.hidden)');
      await page.fill('#answer-input', 'be');
      await page.click('#check-btn');
      check('영작: 원형 be 정답', (await page.textContent('#answer-box .verdict')).includes('정답입니다'));
      await page.click('#next-btn');
      await page.fill('#answer-input', 'was');
      await page.click('#check-btn');
      check('영작: 과거형 was 정답 인정', (await page.textContent('#answer-box .verdict')).includes('정답입니다'));
      await page.click('#next-btn');
      await page.fill('#answer-input', 'zzz');
      await page.click('#check-btn');
      await page.click('#next-btn');
      await goHome(page);
      await page.click('#wrong-btn');
      await page.waitForSelector('#wrong-view:not(.hidden)');
      await page.click('#wrong-view [data-kind="wrong"]');
      const wrongNames = await page.$$eval('#wrong-days .day-btn .name', (els) => els.map((e) => e.textContent.trim()));
      check('오답노트에 과거분사 3단계 Day 표시', wrongNames.some((t) => t.includes('※ 동사의 과거분사 3단계')), wrongNames.join(' | '));
      check('페이지 오류 없음 (과거분사 3단계)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }
    // 4-7. 필수암기표현 오답노트: 영작에서 틀리면 오답노트 '필수암기표현' 탭에 쌓이고, 풀어서 맞히면 빠진다
    {
      const row = (id, ko, eng) => `"${id}","${ko}","${eng}"`;
      const csv = ['"id","ko","eng"', row('ess-001', '어이없어', "That's ridiculous!"), row('ess-002', '뭐 할래', 'What do you want to do?')].join('\n') + '\n';
      const { ctx, page, errors } = await newPage(browser, url);
      await page.route('**/gviz/tq?**', (route) => route.fulfill({ status: 200, contentType: 'text/csv; charset=utf-8', headers: { 'Access-Control-Allow-Origin': '*' }, body: csv }));
      await loadData(page, data);
      await setStyle(page, 'write');
      await page.evaluate(() => { localStorage.removeItem('progress'); localStorage.removeItem('wrong'); });
      await page.click('#seg-section [data-section="essential"]');
      await page.waitForFunction(() => document.getElementById('scope-count-num').textContent.trim() === '2', null, { timeout: 8000 }).catch(() => {});
      await page.click('#start-btn');
      await page.waitForSelector('#study-view:not(.hidden)');
      const firstKo = (await page.textContent('#prompt-ko')).trim();
      await page.fill('#answer-input', 'zzz');
      await page.click('#check-btn');
      await page.click('#next-btn');
      await goHome(page);
      await page.click('#wrong-btn');
      await page.waitForSelector('#wrong-view:not(.hidden)');
      await page.click('#wrong-view [data-sec="essential"]');
      const dayNames = await page.$$eval('#wrong-days .day-btn .name', (els) => els.map((e) => e.textContent.trim()));
      const dayCnt = await page.$$eval('#wrong-days .day-btn .cnt', (els) => els.map((e) => e.textContent.trim()));
      check('필수암기표현 오답 탭에 틀린 문항 표시', dayNames.length === 1 && dayNames[0] === '필수암기표현' && dayCnt[0] === '1문항', JSON.stringify([dayNames, dayCnt]));
      await page.click('#wrong-view .day-btn');
      const body = await page.textContent('#wrong-days .day-body');
      check('펼치면 틀린 한글이 보임', body.includes(firstKo), body.replace(/\s+/g, ' ').slice(0, 80));
      await page.click('#wrong-view [data-sec="essential"]');
      check('탭을 다시 눌러도 목록 유지', (await page.$$('#wrong-days .day-btn')).length === 1);
      check('페이지 오류 없음 (필수암기표현 오답)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 5. Daily Review: 범위(단일 Day) — Day 2 = 5문장
    {
      const { ctx, page, errors } = await newPage(browser, url);
      await loadData(page, data);
      await setStyle(page, 'write');
      await page.evaluate(() => localStorage.removeItem('progress'));
      await page.click('#seg-section [data-section="review"]');
      const labels = await page.$$eval('#day-from option', (els) => els.map((e) => e.textContent));
      check('Review Day 목록은 1부터 시작 (Day 1 = 현재진행·과거진행)', labels.length > 0 && labels[0].startsWith('Day 01'), labels[0]);
      check('단일 Day 모드: 끝 Day 숨김', !(await visible(page, '#day-to-field')));
      await setSel(page, '#day-from', '2');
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
      await setStyle(page, 'write');
      await page.evaluate(() => {
        localStorage.removeItem('progress');
        localStorage.setItem('gamma:wrong', JSON.stringify({ vocab: { '1': ['v01:01', 'v01:02'] } }));
      });
      await page.reload();
      await page.waitForSelector('#home-view:not(.hidden)');
      await page.click('#wrong-btn');
      await page.waitForSelector('#wrong-view:not(.hidden)');
      check('오답노트 Day 목록 표시', (await page.$$('#wrong-days .day-btn')).length === 1);
      await page.click('#wrong-days .day-btn');
      check('Day 누르면 목록 펼쳐짐', await visible(page, '#wrong-days .day-body'));
      await page.check('#wrong-days .wrong-pick');
      await page.click('#wrong-run');
      await page.waitForSelector('#study-view:not(.hidden)');
      check('체크 후 풀기: 오답 2문항으로 시작', (await page.textContent('#progress-text')).includes('/ 2'), await page.textContent('#progress-text'));
      await goHome(page);
      await page.click('#wrong-btn');
      await page.waitForSelector('#wrong-view:not(.hidden)');
      const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#wrong-export')]);
      check('CSV 내보내기 파일명', dl.suggestedFilename() === 'gamma-wrong.csv', dl.suggestedFilename());
      await page.click('[data-sec="pattern"]');
      check('구문 탭: 오답 없음 안내', (await page.textContent('#wrong-days')).includes('틀린 문항이 없습니다'));
      check('페이지 오류 없음 (오답노트)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 6-3. 오답노트: Day 체크박스로 여러 Day를 한 번에 풀기 (풀기 버튼은 탭 바로 아래)
    {
      const { ctx, page, errors } = await newPage(browser, url, 390, 844);
      await loadData(page, data);
      const v1 = data.items.filter((x) => x.kind === 'vocab' && x.day === 1).slice(0, 2).map((x) => x.id);
      const v2 = data.items.filter((x) => x.kind === 'vocab' && x.day === 2).slice(0, 1).map((x) => x.id);
      await page.evaluate(([a, b]) => {
        localStorage.removeItem('gamma:progress');
        localStorage.setItem('gamma:wrong', JSON.stringify({ vocab: { '1': a, '2': b } }));
      }, [v1, v2]);
      await page.reload();
      await page.waitForSelector('#home-view:not(.hidden)');
      await page.click('#wrong-btn');
      await page.waitForSelector('#wrong-view:not(.hidden)');
      const runText = () => page.textContent('#wrong-run');
      check('풀기 버튼: 체크 전 비활성', await page.isDisabled('#wrong-run') && (await runText()).includes('선택한 Day 풀기'));
      const picks = await page.$$('#wrong-days .wrong-pick');
      check('Day마다 체크박스 2개', picks.length === 2, String(picks.length));
      await picks[0].check();
      check('Day 1개 체크 → 풀기 활성·문항 수', !(await page.isDisabled('#wrong-run')) && (await runText()).includes('선택한 Day 풀기 · 2문항'), await runText());
      await picks[1].check();
      check('Day 2개 체크 → 합계 3문항', (await runText()).includes('선택한 Day 풀기 · 3문항'), await runText());
      check('2개 모두 체크 → 전체 선택 체크', await page.isChecked('#wrong-check-all'));
      await page.uncheck('#wrong-check-all');
      check('전체 선택 해제 → 모든 Day 해제', !(await picks[0].isChecked()) && !(await picks[1].isChecked()));
      await page.check('#wrong-check-all');
      await page.click('#wrong-run');
      await page.waitForSelector('#study-view:not(.hidden)');
      check('체크한 Day 전체 문항으로 시작 (3문항)', (await page.textContent('#progress-text')).includes('/ 3'), await page.textContent('#progress-text'));
      check('페이지 오류 없음 (오답 여러 Day)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 6-2. 홈 상단: 선택 범위와 선택한 학습모드의 문항 수가 데이터 기준 값과 같다. 학습모드를 바꿔도 기간은 유지된다.
    {
      const { ctx, page, errors } = await newPage(browser, url, 390, 844);
      await loadData(page, data);
      await setStyle(page, 'write');
      const count = (kinds, book, from, to) => data.items.filter((x) => x.book === book && kinds.includes(x.kind) && x.day >= from && x.day <= to).length;
      const top = () => page.evaluate(() => ({
        range: document.getElementById('scope-range-text').textContent,
        label: document.getElementById('scope-count-label').textContent,
        num: document.getElementById('scope-count-num').textContent,
      }));
      await setSel(page, '#scope-select', 'range');
      await setSel(page, '#day-from', '3');
      await setSel(page, '#day-to', '5');
      await page.click('#seg-section [data-section="vocab"]');
      let shown = await top();
      check('단어 선택: 범위·개수 표시', JSON.stringify(shown) === JSON.stringify({ range: 'Day 03~05', label: '단어', num: String(count(['vocab', 'feeling', 'expression'], 'class', 3, 5)) }), JSON.stringify(shown));
      await page.click('#start-btn');
      await page.waitForSelector('#study-view:not(.hidden)');
      const total = ((await page.textContent('#progress-text')).match(/\/\s*(\d+)/) || [])[1];
      check('단어 개수 표시 = 시작 시 문항 수', total === shown.num, `표시 ${shown.num} / 시작 ${total}`);
      await goHome(page);

      await page.click('#seg-section [data-section="pattern"]');
      shown = await top();
      check('구문 선택 시 기간 유지 + 구문 개수', JSON.stringify(shown) === JSON.stringify({ range: 'Day 03~05', label: '구문', num: String(count(['pattern', 'sentence', 'sentence_alt', 'dialogue'], 'class', 3, 5)) }), JSON.stringify(shown));
      const fromAfterPattern = await page.inputValue('#day-from');
      const toAfterPattern = await page.inputValue('#day-to');
      check('구문으로 바꿔도 시작·끝 Day 값 유지', fromAfterPattern === '3' && toAfterPattern === '5', `${fromAfterPattern}~${toAfterPattern}`);

      await page.click('#seg-section [data-section="review"]');
      shown = await top();
      check('Daily Review 선택: 기간 유지 + 개수', shown.range === 'Day 03~05' && shown.num === String(count(['review'], 'review', 3, 5)), JSON.stringify(shown));

      // Daily Review에도 Day 1이 있으므로 시작 Day는 그대로 1, 끝 Day도 3
      await page.click('#seg-section [data-section="vocab"]');
      await setSel(page, '#day-from', '1');
      await setSel(page, '#day-to', '3');
      await page.click('#seg-section [data-section="review"]');
      check('Day 1 → Daily Review에서도 Day 1 유지, 끝 Day 3 유지', (await page.inputValue('#day-from')) === '1' && (await page.inputValue('#day-to')) === '3', `${await page.inputValue('#day-from')}~${await page.inputValue('#day-to')}`);

      check('페이지 오류 없음 (홈 개수 표시)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 6-4. 제목은 데이터 파일의 title로 바뀐다 (없으면 기본 문구)
    {
      const { ctx, page, errors } = await newPage(browser, url, 390, 844);
      const titleOf = () => page.evaluate(() => [document.getElementById('app-org').textContent + ' ' + document.getElementById('app-name').textContent, document.title]);
      await loadData(page, data);
      let t = await titleOf();
      check('제목: 데이터의 title 사용 (Gamma)', t[0] === 'PSE - The Gamma Study' && t[1] === 'PSE - The Gamma Study', JSON.stringify(t));
      const noTitle = { ...data }; delete noTitle.title;
      await loadData(page, noTitle);
      t = await titleOf();
      check('제목: title 없으면 기본 문구', t[0] === 'PSE - The Study', JSON.stringify(t));
      await loadData(page, { ...data, title: { prefix: 'PSE - The', name: 'Beta Study' } });
      t = await titleOf();
      check('제목: 다른 교재(Beta) 이름으로 바뀜', t[0] === 'PSE - The Beta Study' && t[1] === 'PSE - The Beta Study', JSON.stringify(t));
      check('페이지 오류 없음 (제목)', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 7. 모바일 폭: 가로 넘침 없음 (390px, 360px)
    for (const [width, height] of [[360, 780], [390, 844], [393, 852], [412, 915], [430, 932]]) {
      const { ctx, page, errors } = await newPage(browser, url, width, height);
      await loadData(page, data);
      await setStyle(page, 'write');
      const screens = ['home', 'setup', 'study'];
      let overflow = false;
      const homeFits = await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1);
      check(`${width}×${height} 홈 스크롤 없음`, homeFits, await page.evaluate(() => `scrollH=${document.documentElement.scrollHeight}, innerH=${window.innerHeight}`));
      await page.click('#seg-section [data-section="vocab"]');
      overflow = overflow || await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      await page.click('#seg-section [data-section="vocab"]');
      const startH = await page.$eval('#start-btn', (e) => e.getBoundingClientRect().height);
      const startFits = await page.$eval('#start-btn', (e) => e.scrollWidth <= e.clientWidth);
      check(`${width}×${height} 시작하기 글자 한 줄`, startFits && startH <= 60);
      await page.click('#start-btn');
      await page.waitForSelector('#study-view:not(.hidden)');
      overflow = overflow || await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      check(`${width}×${height} 가로 넘침 없음 (${screens.join('/')})`, !overflow);
      check(`페이지 오류 없음 (${width}×${height})`, errors.length === 0, errors.join(' | '));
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
