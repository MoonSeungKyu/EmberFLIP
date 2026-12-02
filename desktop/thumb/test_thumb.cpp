// CI(윈도우)에서 썸네일 핸들러 DLL을 실제로 불러 시험: test_thumb.exe EmberFLIPThumb.dll sample.efl
// 미리보기가 있는 파일 → 비트맵이 나와야 하고, 미리보기 없는 파일 → 실패를 돌려야 함(탐색기가 아이콘으로 대신 표시)
#include <windows.h>
#include <shlwapi.h>
#include <thumbcache.h>
#include <stdio.h>
#include <shobjidl.h>
#include <shlobj.h>
static const IID IID_TP = { 0xe357fccd, 0xa995, 0x4576, { 0xb0, 0x1f, 0x23, 0x46, 0x30, 0x15, 0x4e, 0x96 } };
static const IID IID_IWS = { 0xb824b49d, 0x22ac, 0x4161, { 0xac, 0x8a, 0x99, 0x16, 0xe8, 0xfa, 0x3f, 0x7f } };
static const CLSID CLS = { 0x6f1c2a0e, 0x5b7d, 0x4e1a, { 0x9c, 0x3b, 0xef, 0x1b, 0x0e, 0x9a, 0x7d, 0x21 } };
typedef HRESULT (WINAPI *GCO)(REFCLSID, REFIID, void **);

static HRESULT thumb(GCO g, IStream *st, UINT cx, LONG *w, LONG *h, int *lit) {
  IClassFactory *f = nullptr; IInitializeWithStream *iw = nullptr; IThumbnailProvider *tp = nullptr;
  HRESULT hr = g(CLS, IID_IClassFactory, (void **)&f);
  if (SUCCEEDED(hr)) hr = f->CreateInstance(nullptr, IID_IWS, (void **)&iw);
  if (SUCCEEDED(hr)) hr = iw->Initialize(st, STGM_READ);
  if (SUCCEEDED(hr)) hr = iw->QueryInterface(IID_TP, (void **)&tp);
  HBITMAP hb = nullptr; WTS_ALPHATYPE a;
  if (SUCCEEDED(hr)) hr = tp->GetThumbnail(cx, &hb, &a);
  if (SUCCEEDED(hr) && hb) {
    BITMAP bm; GetObject(hb, sizeof bm, &bm); *w = bm.bmWidth; *h = bm.bmHeight; *lit = 0;
    const BYTE *px = (const BYTE *)bm.bmBits;
    for (LONG i = 0; i < bm.bmWidth * bm.bmHeight; i++) if (px[i * 4] > 40 || px[i * 4 + 1] > 40 || px[i * 4 + 2] > 40) (*lit)++;
    DeleteObject(hb);
  }
  if (tp) tp->Release(); if (iw) iw->Release(); if (f) f->Release();
  return hr;
}

// 등록 뒤 실제 셸 경로로 시험: test_thumb.exe --shell file.efl
// 탐색기와 같은 방법(IShellItemImageFactory, 썸네일만)으로 썸네일을 받고, .efl 형식 이름·기본 프로그램을 확인
static int shellTest(const char *file) {
  CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
  wchar_t w[MAX_PATH * 2], full[MAX_PATH * 2];
  MultiByteToWideChar(CP_ACP, 0, file, -1, w, MAX_PATH * 2);
  GetFullPathNameW(w, MAX_PATH * 2, full, nullptr);
  int fail = 0;
  wchar_t buf[512]; DWORD n = 512;
  HRESULT hr = AssocQueryStringW(0, ASSOCSTR_FRIENDLYDOCNAME, L".efl", nullptr, buf, &n);
  printf("type name hr=0x%08lx ok=%d\n", hr, SUCCEEDED(hr) && wcsstr(buf, L"EmberFLIP") != nullptr);
  if (FAILED(hr) || !wcsstr(buf, L"EmberFLIP")) fail = 1;
  n = 512; hr = AssocQueryStringW(0, ASSOCSTR_EXECUTABLE, L".efl", nullptr, buf, &n);
  printf("open with hr=0x%08lx exe=%d\n", hr, SUCCEEDED(hr) && wcsstr(buf, L"EmberFLIP.exe") != nullptr);
  if (FAILED(hr) || !wcsstr(buf, L"EmberFLIP.exe")) fail = 1;
  IUnknown *u = nullptr;
  hr = CoCreateInstance(CLS, nullptr, CLSCTX_INPROC_SERVER, IID_TP, (void **)&u);
  printf("CoCreateInstance(registered CLSID) hr=0x%08lx\n", hr);
  if (FAILED(hr)) fail = 1; else u->Release();
  // 비교용: 같은 폴더에 PNG를 만들어 윈도우 기본 썸네일이 이 환경에서 되는지 확인
  {
    wchar_t png[MAX_PATH * 2]; wcscpy(png, full); wchar_t *sl = wcsrchr(png, L'\\'); if (sl) wcscpy(sl + 1, L"control.png");
    static const BYTE onepx[] = { 0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A,0,0,0,0x0D,0x49,0x48,0x44,0x52,0,0,0,1,0,0,0,1,8,6,0,0,0,0x1F,0x15,0xC4,0x89,0,0,0,0x0D,0x49,0x44,0x41,0x54,0x78,0x9C,0x63,0xF8,0xCF,0xC0,0xF0,0x1F,0,0x05,0x00,0x01,0xFF,0x56,0xB1,0x1C,0x5E,0,0,0,0,0x49,0x45,0x4E,0x44,0xAE,0x42,0x60,0x82 };
    HANDLE h = CreateFileW(png, GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, 0, nullptr); DWORD wr; WriteFile(h, onepx, sizeof onepx, &wr, nullptr); CloseHandle(h);
    IShellItemImageFactory *pf = nullptr; HBITMAP pb = nullptr;
    HRESULT ph = SHCreateItemFromParsingName(png, nullptr, IID_PPV_ARGS(&pf));
    if (SUCCEEDED(ph)) ph = pf->GetImage({ 96, 96 }, SIIGBF_THUMBNAILONLY, &pb);
    printf("control PNG shell thumbnail hr=0x%08lx\n", ph);
    if (pb) DeleteObject(pb); if (pf) pf->Release();
  }
  IShellItemImageFactory *f = nullptr;
  hr = SHCreateItemFromParsingName(full, nullptr, IID_PPV_ARGS(&f));
  HBITMAP hb = nullptr;
  if (SUCCEEDED(hr)) hr = f->GetImage({ 256, 256 }, SIIGBF_THUMBNAILONLY, &hb);
  LONG bw = 0, bh = 0;
  if (SUCCEEDED(hr) && hb) { BITMAP bm; GetObject(hb, sizeof bm, &bm); bw = bm.bmWidth; bh = bm.bmHeight; DeleteObject(hb); }
  printf("shell thumbnail hr=0x%08lx size=%ldx%ld\n", hr, bw, bh);
  if (FAILED(hr) || bw <= 0) fail = 1;
  if (f) f->Release();
  puts(fail ? "FAIL" : "OK");
  return fail;
}

int main(int argc, char **argv) {
  if (argc >= 3 && !strcmp(argv[1], "--shell")) return shellTest(argv[2]);
  if (argc < 3) { puts("usage: test_thumb dll file.efl"); return 2; }
  CoInitialize(nullptr);
  HMODULE m = LoadLibraryA(argv[1]);
  if (!m) { printf("DLL load failed %lu\n", GetLastError()); return 1; }
  GCO g = (GCO)GetProcAddress(m, "DllGetClassObject");
  if (!g || !GetProcAddress(m, "DllCanUnloadNow")) { puts("exports missing"); return 1; }
  int fail = 0;
  UINT sizes[] = { 32, 96, 256, 1024 };
  for (UINT cx : sizes) {
    IStream *st = nullptr;
    if (FAILED(SHCreateStreamOnFileA(argv[2], STGM_READ, &st))) { puts("open failed"); return 1; }
    LONG w = 0, h = 0; int lit = 0;
    HRESULT hr = thumb(g, st, cx, &w, &h, &lit);
    st->Release();
    printf("cx=%u hr=0x%08lx size=%ldx%ld bright=%d\n", cx, hr, w, h, lit);
    if (FAILED(hr) || w <= 0 || h <= 0 || (LONG)cx < w || (LONG)cx < h || (w != (LONG)cx && h != (LONG)cx && cx < 256) || lit == 0) fail = 1;
  }
  const char old[] = "{\"ver\":1,\"layers\":[]}";
  IStream *ms = SHCreateMemStream((const BYTE *)old, sizeof old - 1);
  LONG w = 0, h = 0; int lit = 0;
  HRESULT hr = thumb(g, ms, 96, &w, &h, &lit);
  ms->Release();
  printf("no-preview file hr=0x%08lx (should fail)\n", hr);
  if (SUCCEEDED(hr)) fail = 1;
  typedef HRESULT (WINAPI *CUN)();
  printf("DllCanUnloadNow=0x%08lx\n", ((CUN)GetProcAddress(m, "DllCanUnloadNow"))());
  puts(fail ? "FAIL" : "OK");
  return fail;
}
