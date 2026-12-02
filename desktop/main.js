const { app, BrowserWindow, Menu, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const updater = require('./updater');

// 등록만 하고 종료하는 실행 (성공 0, 실패 1)
//  --register-efl           : 사용자(HKCU) .efl 연결·아이콘·썸네일 등록 (CI 시험용)
//  --register-thumb-machine : 썸네일 핸들러를 컴퓨터 전체(HKLM)에 등록. 관리자 권한으로 실행됨(앱이 UAC로 띄움)
const REGISTER_ONLY = process.argv.includes('--register-efl') || process.argv.includes('--register-thumb-machine');
if (REGISTER_ONLY) app.whenReady().then(() => process.argv.includes('--register-thumb-machine') ? registerThumbMachine() : registerEfl(true)).then(ok => app.exit(ok ? 0 : 1));
else if (!app.requestSingleInstanceLock()) { app.quit(); }
const NATIVE_MENU = process.platform === 'darwin' || process.env.EMBER_NATIVE_MENU === '1';

// 시스템 메뉴 막대(macOS 화면 맨 위): 앱 안의 메뉴 구조를 그대로 옮기고, 누르면 앱 안의 같은 항목을 실행
const KEYMAP = { Ctrl: 'CmdOrCtrl', Del: 'Delete', '↑': 'Up', '↓': 'Down', '←': 'Left', '→': 'Right', Esc: 'Escape' };
function accel(k) {
  if (!k) return undefined;
  const parts = k === '+' ? ['Plus'] : k.split('+').map(p => KEYMAP[p] || p);
  const ok = parts.every(p => /^(CmdOrCtrl|Alt|Shift|Delete|Up|Down|Left|Right|Escape|Enter|Home|End|Space|Tab|Plus|F\d{1,2}|[A-Za-z0-9]|[\[\];,.=\-\/`'\\])$/.test(p));
  return ok ? parts.join('+') : undefined;
}
ipcMain.on('ember:menu', (e, data) => {
  if (!NATIVE_MENU || !Array.isArray(data)) return;
  const send = at => () => e.sender.send('ember:menu-click', at);
  const tpl = [{ role: 'appMenu' }, ...data.map(m => ({ label: m.label, submenu: m.items.map(it => it.sep ? { type: 'separator' } : {
    label: it.label, enabled: !it.disabled, click: send(it.at),
    ...(it.check === null ? {} : { type: 'checkbox', checked: it.check }),
    ...(accel(it.key) ? { accelerator: accel(it.key), registerAccelerator: false } : {})
  }) }))];
  try { Menu.setApplicationMenu(Menu.buildFromTemplate(tpl)); } catch (err) { console.error(err); }
});
// 앱 본체 버전 (package.json version = 릴리스 태그). 도움말 메뉴에 표시
ipcMain.on('ember:version', e => { e.returnValue = app.getVersion(); });
let win = null;
const WIN_BAR_H = 32, WIN_BTN_W = 140; // Windows 창 버튼 줄 높이, 버튼 3개 폭(약 46px×3)
let lastDir = null, lastSave = 0;

function createWindow() {
  win = new BrowserWindow({
    width: 1600, height: 1000, minWidth: 900, minHeight: 600,
    title: 'EmberFLIP', backgroundColor: '#161618', show: false,
    // 창·작업 표시줄 아이콘 (Windows/Linux). 실행 파일 아이콘은 패키징 시 --icon=build/icon(.ico/.icns)
    icon: path.join(__dirname, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    autoHideMenuBar: true,
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hidden', trafficLightPosition: { x: 14, y: 11 } } : {}),
    // Windows: 시스템 제목 표시줄을 없애고 최소화·최대화·닫기 버튼을 앱 메뉴 줄 오른쪽에 겹침
    ...(process.platform === 'win32' ? { titleBarStyle: 'hidden', titleBarOverlay: { color: '#232326', symbolColor: '#d0d0d0', height: WIN_BAR_H } } : {}),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, spellcheck: false }
  });
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  updater.attach(win, 'EmberFLIP'); // 웹에서 받은 최신본(없으면 앱 원본)을 열고, 새 버전 확인
  // macOS: 시스템 제목 표시줄 없이 신호등 버튼을 메뉴 줄 왼쪽에 겹침. 메뉴 줄 빈 곳을 끌면 창 이동
  if (NATIVE_MENU) {
    // 메뉴는 시스템 메뉴 막대로 옮겼으니 앱 안의 메뉴 줄은 숨기고, 도구 옵션 바를 맨 위로
    const css = `.app>header>.brand,.app>header>.menubar{display:none!important}
.app>header{padding-top:0!important}
.app>header .optbar{margin-top:0!important;border-top:0!important;padding-left:80px!important;-webkit-app-region:drag}
.app>header .optbar *{-webkit-app-region:no-drag}`;
    let key = null;
    const on = async () => { if (!key) key = await win.webContents.insertCSS(css); };
    const off = async () => { if (key) { await win.webContents.removeInsertedCSS(key); key = null; } };
    win.webContents.on('did-finish-load', () => { key = null; if (!win.isFullScreen()) on(); });
    win.on('enter-full-screen', off);
    win.on('leave-full-screen', on);
  }
  // Windows: 메뉴 줄 높이를 창 버튼 높이에 맞추고, 오른쪽은 버튼 자리만큼 비우고, 메뉴 줄 빈 곳을 끌면 창 이동
  if (process.platform === 'win32') {
    const css = `.app>header{position:relative;padding-top:0!important}
.app>header::before{content:'';position:absolute;left:0;right:0;top:0;height:${WIN_BAR_H}px;-webkit-app-region:drag}
.app>header>.brand,.app>header>.menubar{position:relative;height:${WIN_BAR_H}px;display:flex;align-items:center}
.app>header>.menubar{margin-right:${WIN_BTN_W}px}
.app>header button,.app>header .menu-list,.app>header .optbar{-webkit-app-region:no-drag}
.app>header .optbar{margin-top:0!important}`;
    win.webContents.on('did-finish-load', () => { win.webContents.insertCSS(css).catch(() => {}); });
  }
  // 패널을 앱 밖 별도 창으로 꺼내기(창 이름 efp_…): 허용. 외부 링크는 기본 브라우저로, 그 밖의 새 창은 열지 않음
  win.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if ((url === 'about:blank' || url === '') && /^efp_/.test(frameName || '')) {
      return { action: 'allow', overrideBrowserWindowOptions: {
        backgroundColor: '#1e1e20', autoHideMenuBar: true, minWidth: 110, minHeight: 120, fullscreenable: false,
        icon: path.join(__dirname, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
        // Windows: 앱 창보다 항상 위에(포토샵 떠 있는 패널처럼). macOS는 부모를 두면 앱 창과 같이 움직여서 두지 않음
        ...(process.platform === 'win32' ? { parent: win } : {})
      } };
    }
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // 꺼낸 패널 창: 메뉴 줄 없음, F12 개발자 도구
  win.webContents.on('did-create-window', child => {
    child.setMenu(null);
    child.webContents.on('before-input-event', (e, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') { child.webContents.toggleDevTools(); e.preventDefault(); }
    });
  });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); } });
  // 디버그: F12 개발자 도구
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') { win.webContents.toggleDevTools(); e.preventDefault(); }
  });
  // 혹시 일반 다운로드가 생기면 저장 위치를 묻기
  win.webContents.session.on('will-download', (e, item) => {
    item.setSaveDialogOptions({ defaultPath: path.join(lastDir || app.getPath('documents'), item.getFilename()) });
  });
}

// 저장: 처음엔 위치를 묻고, 3초 안에 이어지는 저장(PNG 시퀀스 등)은 같은 폴더에 바로 저장
ipcMain.handle('ember:save', async (_e, name, data) => {
  const safe = String(name).replace(/[\\/:*?"<>|]/g, '_');
  let target;
  if (lastDir && Date.now() - lastSave < 3000) target = path.join(lastDir, safe);
  else {
    const ext = path.extname(safe).slice(1) || '*';
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(lastDir || app.getPath('documents'), safe), filters: [{ name: ext.toUpperCase(), extensions: [ext] }, { name: '모든 파일', extensions: ['*'] }] });
    if (r.canceled || !r.filePath) return 'cancel';
    target = r.filePath;
  }
  try { await fs.promises.writeFile(target, Buffer.from(data)); lastDir = path.dirname(target); lastSave = Date.now(); return 'ok'; }
  catch (err) { return 'fail'; }
});

// 프로젝트 저장(포토샵식): 이번 실행에서 사용자가 대화창으로 고른(열기·저장) 파일이면 묻지 않고 덮어쓰기.
// 처음 저장, 다른 이름으로 저장, 대화창으로 고른 적 없는 경로(지난 실행의 최근 프로젝트 등)는 위치를 물음
const picked = new Set();
ipcMain.handle('ember:save-at', async (_e, file, name, data) => {
  const safe = String(name).replace(/[\\/:*?"<>|]/g, '_');
  let target = file && picked.has(String(file)) ? String(file) : null;
  if (!target) {
    const ext = path.extname(safe).slice(1) || '*';
    const def = file && path.isAbsolute(String(file)) ? String(file) : path.join(lastDir || app.getPath('documents'), safe);
    const r = await dialog.showSaveDialog(win, { defaultPath: def, filters: [{ name: ext.toUpperCase(), extensions: [ext] }, { name: '모든 파일', extensions: ['*'] }] });
    if (r.canceled || !r.filePath) return { status: 'cancel' };
    target = r.filePath;
  }
  try {
    await fs.promises.writeFile(target, Buffer.from(data));
    picked.add(target); lastDir = path.dirname(target);
    return { status: 'ok', path: target, name: path.basename(target) };
  } catch (err) { return { status: 'fail' }; }
});
ipcMain.handle('ember:open', async () => {
  const r = await dialog.showOpenDialog(win, { defaultPath: lastDir || app.getPath('documents'), properties: ['openFile'],
    filters: [{ name: 'EmberFLIP 프로젝트', extensions: ['efl', 'json'] }, { name: '모든 파일', extensions: ['*'] }] });
  if (r.canceled || !r.filePaths || !r.filePaths[0]) return null;
  const p = r.filePaths[0];
  try { const text = await fs.promises.readFile(p, 'utf8'); picked.add(p); lastDir = path.dirname(p); return { path: p, name: path.basename(p), text }; }
  catch (err) { return { error: true }; }
});

// .efl 파일 더블클릭(또는 앱 아이콘에 끌어 놓기)으로 열기
// Windows: 실행 인자로 경로가 옴(이미 켜져 있으면 second-instance). macOS: open-file 이벤트
const pendingOpen = [];
const eflArg = argv => (argv || []).slice(1).find(a => /\.efl$/i.test(a) && fs.existsSync(a));
async function openFromOS(p) {
  if (!p) return;
  if (!win || win.webContents.isLoading()) { pendingOpen.push(p); return; }
  try {
    const text = await fs.promises.readFile(p, 'utf8');
    picked.add(p); lastDir = path.dirname(p); // 열린 파일이니 Ctrl+S는 묻지 않고 덮어쓰기
    win.webContents.send('ember:open-file', { path: p, name: path.basename(p), text });
  } catch (err) { console.error(err); }
  if (win.isMinimized()) win.restore();
  win.focus();
}
app.on('open-file', (e, p) => { e.preventDefault(); openFromOS(p); });
pendingOpen.push(...[eflArg(process.argv)].filter(Boolean));

// Windows: .efl 확장자를 이 앱에 연결(탐색기 아이콘 = EmberFLIP 아이콘, 더블클릭하면 이 앱에서 열림)하고,
// 썸네일 핸들러(resources/EmberFLIPThumb.dll, 소스 desktop/thumb)로 작업 화면 미리보기를 탐색기 썸네일로 보여 줌.
// zip 앱이라 설치 프로그램이 없으므로 실행할 때 현재 사용자 레지스트리(HKCU)에 등록. 앱 위치가 바뀌면 다시 등록
const THUMB_CLSID = '{6F1C2A0E-5B7D-4E1A-9C3B-EF1B0E9A7D21}'; // desktop/thumb/efl_thumb.cpp 와 같아야 함
const THUMB_IID = '{e357fccd-a995-4576-b01f-234630154e96}';   // IThumbnailProvider
function registerEfl(force) {
  if (process.platform !== 'win32' || !app.isPackaged) return Promise.resolve(false);
  const { execFile } = require('child_process');
  const logLines = [`${new Date().toISOString()} ${app.getVersion()} ${process.execPath}`];
  const log = t => logLines.push(t);
  const reg = args => new Promise(res => execFile('reg', args, { windowsHide: true }, (err, out, errOut) => {
    if (err && args[0] === 'add') log(`실패: reg ${args.join(' ')} → ${String(errOut || err.message).trim()}`);
    res(err ? null : String(out));
  }));
  const C = 'HKCU\\Software\\Classes', ID = 'EmberFLIP.Project', exe = process.execPath;
  const icon = `"${exe}",0`, cmd = `"${exe}" "%1"`;
  const dll = path.join(process.resourcesPath, 'EmberFLIPThumb.dll'), hasDll = fs.existsSync(dll);
  const K = {
    ext: `${C}\\.efl`, id: `${C}\\${ID}`, icon: `${C}\\${ID}\\DefaultIcon`, cmd: `${C}\\${ID}\\shell\\open\\command`,
    clsid: `${C}\\CLSID\\${THUMB_CLSID}`, inproc: `${C}\\CLSID\\${THUMB_CLSID}\\InprocServer32`,
    shx: `${C}\\.efl\\ShellEx\\${THUMB_IID}`, shxId: `${C}\\${ID}\\ShellEx\\${THUMB_IID}`
  };
  return (async () => {
    const [ext, cur, inproc] = await Promise.all([reg(['query', K.ext, '/ve']), reg(['query', K.cmd, '/ve']), reg(['query', K.inproc, '/ve'])]);
    const thumbOk = !hasDll || (inproc && inproc.toLowerCase().includes(dll.toLowerCase()));
    if (!force && ext && ext.includes(ID) && cur && cur.includes(cmd) && thumbOk) return true; // 이미 이 위치로 등록됨
    log(`등록 시작 (썸네일 DLL ${hasDll ? '있음' : '없음'})`);
    const set = (key, val, name, type) => reg(['add', key, ...(name ? ['/v', name] : ['/ve']), '/t', type || 'REG_SZ', '/d', val, '/f']);
    let ok = true;
    const steps = [[K.ext, ID], [K.id, 'EmberFLIP 프로젝트'], [K.icon, icon], [K.cmd, cmd]];
    if (hasDll) steps.push([K.clsid, 'EmberFLIP 썸네일'], [K.inproc, dll], [K.inproc, 'Apartment', 'ThreadingModel'],
      [K.shx, THUMB_CLSID], [K.shxId, THUMB_CLSID],
      [K.id, icon, 'TypeOverlay']); // 썸네일 오른쪽 아래 작은 EmberFLIP 아이콘(포토샵 PSD처럼)
    for (const [key, val, name, type] of steps) if ((await set(key, val, name, type)) === null) ok = false;
    // 탐색기에 '파일 연결이 바뀌었음'을 알림. 안 하면 탐색기를 다시 시작할 때까지 예전 아이콘
    const n = await notifyAssocChanged(); if (n) log(`탐색기 알림 실패: ${n}`);
    log(ok ? '등록 완료' : '일부 실패');
    return ok;
  })().catch(err => { log(`오류: ${err && err.stack || err}`); return false; }).then(ok => {
    // 문제를 찾을 수 있게 결과를 남김: %APPDATA%\EmberFLIP\efl-register.log
    if (logLines.length > 1) try { fs.appendFileSync(path.join(app.getPath('userData'), 'efl-register.log'), logLines.join('\n') + '\n'); } catch (_) {}
    return ok;
  });
}

// 탐색기에 파일 연결 변경 알림(SHChangeNotify SHCNE_ASSOCCHANGED). 실패하면 오류 문구, 성공하면 ''
function runPS(script, extra) {
  const { execFile } = require('child_process');
  return new Promise(res => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { windowsHide: true, ...(extra || {}) }, err => res(err ? String(err.message) : '')));
}
function notifyAssocChanged() {
  return runPS("Add-Type -Namespace EmberFLIP -Name Shell -MemberDefinition '[DllImport(\"shell32.dll\")] public static extern void SHChangeNotify(int e, uint f, System.IntPtr a, System.IntPtr b);'; [EmberFLIP.Shell]::SHChangeNotify(0x08000000, 0x1000, [System.IntPtr]::Zero, [System.IntPtr]::Zero)");
}

// 탐색기 썸네일은 썸네일 핸들러가 컴퓨터 전체(HKLM)에 등록돼 있어야 나옴. 사용자(HKCU) 등록만으로는 탐색기가 썸네일을
// 잠깐 보여 줬다가 다시 만들 때 찾지 못해 아이콘으로 돌아감(CI에서 확인: HKCU → REGDB_E_CLASSNOTREG, HKLM → 성공).
// 그래서 처음 한 번(또는 앱 폴더를 옮긴 뒤) 사용자에게 묻고 관리자 권한(UAC)으로 이 앱을 --register-thumb-machine 으로 실행
const thumbDll = () => path.join(process.resourcesPath, 'EmberFLIPThumb.dll');
function regRun(args) {
  const { execFile } = require('child_process');
  return new Promise(res => execFile('reg', args, { windowsHide: true }, (err, out) => res(err ? null : String(out))));
}
async function registerThumbMachine() { // 관리자 권한으로 실행된 쪽
  if (process.platform !== 'win32') return false;
  const C = 'HKLM\\Software\\Classes', dll = thumbDll();
  if (!fs.existsSync(dll)) return false;
  let ok = true;
  for (const a of [[`${C}\\CLSID\\${THUMB_CLSID}`, '/ve', '/d', 'EmberFLIP 썸네일'], [`${C}\\CLSID\\${THUMB_CLSID}\\InprocServer32`, '/ve', '/d', dll],
    [`${C}\\CLSID\\${THUMB_CLSID}\\InprocServer32`, '/v', 'ThreadingModel', '/d', 'Apartment'], [`${C}\\.efl\\ShellEx\\${THUMB_IID}`, '/ve', '/d', THUMB_CLSID]])
    if ((await regRun(['add', a[0], ...a.slice(1), '/f'])) === null) ok = false;
  await notifyAssocChanged();
  return ok;
}
async function ensureThumbMachine() { // 보통 실행에서
  if (process.platform !== 'win32' || !app.isPackaged || !fs.existsSync(thumbDll())) return;
  const cur = await regRun(['query', `HKLM\\Software\\Classes\\CLSID\\${THUMB_CLSID}\\InprocServer32`, '/ve']);
  if (cur && cur.toLowerCase().includes(thumbDll().toLowerCase())) return; // 이미 이 위치로 등록됨
  const pref = path.join(app.getPath('userData'), 'thumb-register.json');
  let p = {}; try { p = JSON.parse(fs.readFileSync(pref, 'utf8')); } catch (_) {}
  if (p.never) return;
  if (!win || win.isDestroyed() || !win.isVisible()) return;
  const r = await dialog.showMessageBox(win, {
    type: 'question', title: 'EmberFLIP', buttons: ['켜기', '나중에', '다시 묻지 않기'], defaultId: 0, cancelId: 1, noLink: true,
    message: '탐색기에서 작업 파일(.efl) 썸네일을 보이게 할까요?',
    detail: '썸네일 기능을 윈도우에 등록하려면 관리자 권한이 한 번 필요해요. 다음 창에서 \'예\'를 눌러 주세요.\n앱 폴더를 옮기면 다시 물어봐요.'
  });
  if (r.response === 2) { try { fs.writeFileSync(pref, JSON.stringify({ never: true })); } catch (_) {} return; }
  if (r.response !== 0) return;
  const q = s => "'" + String(s).replace(/'/g, "''") + "'";
  const err = await runPS(`$p = Start-Process -FilePath ${q(process.execPath)} -ArgumentList '--register-thumb-machine' -Verb RunAs -Wait -PassThru; exit $p.ExitCode`);
  const done = await regRun(['query', `HKLM\\Software\\Classes\\CLSID\\${THUMB_CLSID}\\InprocServer32`, '/ve']);
  if (done && done.toLowerCase().includes(thumbDll().toLowerCase())) {
    dialog.showMessageBox(win, { type: 'info', title: 'EmberFLIP', message: '썸네일을 켰어요.', detail: '탐색기 창을 새로 열면 작업 파일이 썸네일로 보여요.', noLink: true });
  } else if (err) {
    dialog.showMessageBox(win, { type: 'warning', title: 'EmberFLIP', message: '썸네일을 켜지 못했어요.', detail: '관리자 권한 창에서 \'아니요\'를 눌렀다면 다음 실행 때 다시 물어봐요.', noLink: true });
  }
}

app.on('second-instance', (_e, argv) => {
  const p = eflArg(argv);
  if (p) openFromOS(p);
  else if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});
if (!REGISTER_ONLY) app.whenReady().then(() => {
  Menu.setApplicationMenu(NATIVE_MENU?Menu.buildFromTemplate([{role:'appMenu'}]):null); createWindow();
  // 화면을 다 불러온 뒤 기다리던 파일 열기 (업데이트로 화면을 다시 불러와도 남은 게 없으면 아무것도 안 함)
  win.webContents.on('did-finish-load', () => { pendingOpen.splice(0).forEach(openFromOS); });
  // 창이 뜬 뒤 썸네일 등록(관리자 권한)이 필요하면 물어봄
  registerEfl().then(() => setTimeout(() => ensureThumbMachine().catch(() => {}), 2500));
});
app.on('window-all-closed', () => app.quit());
