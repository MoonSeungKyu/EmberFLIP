// 자동 업데이트: 웹 주소(package.json의 updateUrl)에서 최신 HTML을 받아 내 컴퓨터에 보관하고,
// 다음 실행부터(또는 "지금 적용"을 누르면 바로) 그 사본을 연다. 인터넷이 없으면 마지막으로 받은 사본,
// 그것도 없으면 앱에 들어 있는 원본을 연다. 열리는 주소는 언제나 file:// 이라 저장해 둔 설정·최근 작업은 그대로.
// 실행 중에는 화면(HTML)의 도움말 › 업데이트 확인이 ember:update-check / ember:update-apply 로 확인·적용한다 (앱 재시작 없음).
const { app, net, dialog, ipcMain, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const pkg = require('./package.json');

const URL = (pkg.updateUrl || '').trim();
const MARK = pkg.updateMark || '<title>';           // 받은 파일이 진짜 툴 HTML인지 확인할 문자열
const dir = () => path.join(app.getPath('userData'), 'web');
const cacheFile = () => path.join(dir(), 'index.html');
const metaFile = () => path.join(dir(), 'meta.json');
const bundled = path.join(__dirname, 'index.html');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const versionOf = b => { const m = b.toString('utf8', 0, 4000).match(/<meta name="app-version" content="([^"]+)"/); return m ? m[1] : ''; };

let loadedHash = '';   // 지금 창에 열려 있는 HTML의 해시 — 받아 둔 사본과 다르면 "새 버전 있음"
let pageAware = false; // 이번 실행에서 화면의 업데이트 확인을 이미 썼으면 시작 대화창은 띄우지 않음
let running = null;    // 동시에 여러 번 확인하지 않도록

function readMeta() { try { return JSON.parse(fs.readFileSync(metaFile(), 'utf8')); } catch { return {}; } }

// 열 파일 고르기: 앱 버전이 바뀌었으면(새로 설치) 옛 사본은 버리고 앱 원본부터
function pickFile() {
  const m = readMeta();
  if (m.appVersion !== app.getVersion()) { try { fs.rmSync(dir(), { recursive: true, force: true }); } catch {} return bundled; }
  return fs.existsSync(cacheFile()) ? cacheFile() : bundled;
}
// 지금 가장 최신인 파일(받아 둔 사본, 없으면 원본)
const latestFile = () => (fs.existsSync(cacheFile()) && readMeta().appVersion === app.getVersion()) ? cacheFile() : bundled;

function valid(buf) {
  if (buf.length < 50000) return false;               // 오류 페이지 등 너무 작은 파일 거르기
  const s = buf.toString('utf8');
  return s.includes(MARK) && s.includes('class="menubar"') && /<\/(script|html)>\s*$/i.test(s); // 끝까지 다 받았는지
}

// 새 버전 확인. 바뀌었으면 저장하고 true. 실패하면 오류를 던짐
async function download() {
  if (!URL) throw new Error('no update url');
  const r = await net.fetch(URL + (URL.includes('?') ? '&' : '?') + 't=' + Date.now(), { cache: 'no-store' });
  if (!r.ok) throw new Error('http ' + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  if (!valid(buf)) throw new Error('invalid file');
  const h = sha(buf);
  if (h === sha(fs.readFileSync(latestFile()))) return false;
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(cacheFile() + '.tmp', buf);
  fs.renameSync(cacheFile() + '.tmp', cacheFile());
  fs.writeFileSync(metaFile(), JSON.stringify({ appVersion: app.getVersion(), hash: h, at: new Date().toISOString() }));
  return true;
}
function fetchLatest() { if (!running) running = download().finally(() => { running = null; }); return running; }

// 백그라운드로 새 버전 확인. 바뀌었으면 onNew() 호출
async function check(onNew) {
  try { if (await fetchLatest()) onNew && onNew(); } catch (e) { console.warn('update check failed:', e && e.message); }
}

function load(win, file) { loadedHash = sha(fs.readFileSync(file)); win.loadFile(file); }

// 화면의 "업데이트 확인": 최신본을 받아 두고 { ready: 지금 화면과 다른지, version } 을 돌려줌
ipcMain.handle('ember:update-check', async () => {
  pageAware = true;
  let error = '';
  try { await fetchLatest(); } catch (e) { error = (e && e.message) || 'fail'; }
  const buf = fs.readFileSync(latestFile());
  return { ready: sha(buf) !== loadedHash, version: versionOf(buf), error };
});
// 화면의 "지금 업데이트": 받아 둔 최신본으로 다시 불러옴 (앱은 그대로)
ipcMain.handle('ember:update-apply', e => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!win || win.isDestroyed()) return false;
  load(win, latestFile());
  return true;
});

// 창에 연결: 사본(또는 원본)을 열고, 새 버전을 받으면 지금 적용할지 물음
function attach(win, appName) {
  load(win, pickFile());
  check(() => {
    const ask = async () => {
      if (win.isDestroyed() || pageAware) return;
      const r = await dialog.showMessageBox(win, {
        type: 'info', buttons: ['지금 적용', '다음에 실행할 때'], defaultId: 1, cancelId: 1,
        message: appName + ' 새 버전을 받았어요',
        detail: '지금 적용하면 화면을 다시 불러와요. 저장하지 않은 작업이 있으면 먼저 저장한 뒤 적용하세요.'
      });
      if (r.response === 0 && !win.isDestroyed()) load(win, latestFile());
    };
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', ask); else ask();
  });
}

module.exports = { attach, check, pickFile };
