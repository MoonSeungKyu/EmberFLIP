// EmberFLIP .efl 썸네일 핸들러 (Windows 탐색기용 IThumbnailProvider)
// .efl 은 JSON 이고, 앱이 저장할 때 맨 앞에 {"efthumb":"data:image/png;base64,...", ...} 로 미리보기 PNG를 넣는다.
// 이 DLL은 파일 앞부분에서 그 PNG를 꺼내 WIC로 디코딩해 탐색기에 돌려준다. 미리보기가 없는 옛 파일은 실패를 돌려
// 탐색기가 보통 아이콘(EmberFLIP 아이콘)을 보여 준다.
// 빌드: x86_64-w64-mingw32-g++ -O2 -shared -static -o EmberFLIPThumb.dll efl_thumb.cpp efl_thumb.def -lole32 -luuid -lwindowscodecs -lshlwapi -lcrypt32 -lgdi32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <objbase.h>
#include <shlwapi.h>
#include <thumbcache.h>
#include <wincodec.h>
#include <wincrypt.h>
#include <new>

// {6F1C2A0E-5B7D-4E1A-9C3B-EF1B0E9A7D21}  main.js 의 THUMB_CLSID 와 같아야 함
static const CLSID CLSID_EflThumb = { 0x6f1c2a0e, 0x5b7d, 0x4e1a, { 0x9c, 0x3b, 0xef, 0x1b, 0x0e, 0x9a, 0x7d, 0x21 } };
static const IID IID_IInitializeWithStream_ = { 0xb824b49d, 0x22ac, 0x4161, { 0xac, 0x8a, 0x99, 0x16, 0xe8, 0xfa, 0x3f, 0x7f } };
static const IID IID_IThumbnailProvider_ = { 0xe357fccd, 0xa995, 0x4576, { 0xb0, 0x1f, 0x23, 0x46, 0x30, 0x15, 0x4e, 0x96 } };

static LONG g_refs = 0;
static const char PREFIX[] = "{\"efthumb\":\"data:image/png;base64,";
static const ULONG MAX_HEAD = 8 * 1024 * 1024; // 미리보기는 파일 맨 앞에 있으니 앞부분만 읽음

// 스트림 앞부분에서 base64 PNG를 꺼내 바이트로 (호출한 쪽에서 delete[])
static HRESULT ReadPng(IStream *st, BYTE **out, DWORD *outLen) {
  *out = nullptr; *outLen = 0;
  char *buf = new (std::nothrow) char[MAX_HEAD + 1];
  if (!buf) return E_OUTOFMEMORY;
  ULONG total = 0;
  while (total < MAX_HEAD) {
    ULONG got = 0;
    HRESULT hr = st->Read(buf + total, MAX_HEAD - total, &got);
    if (FAILED(hr) || got == 0) break;
    total += got;
    if (total >= sizeof(PREFIX) - 1 && memcmp(buf, PREFIX, sizeof(PREFIX) - 1) != 0) break; // 미리보기 없는 파일
    if (total > sizeof(PREFIX) && memchr(buf + sizeof(PREFIX) - 1, '"', total - (sizeof(PREFIX) - 1))) break;
  }
  buf[total] = 0;
  HRESULT hr = E_FAIL;
  if (total > sizeof(PREFIX) && memcmp(buf, PREFIX, sizeof(PREFIX) - 1) == 0) {
    const char *b64 = buf + sizeof(PREFIX) - 1;
    const char *end = (const char *)memchr(b64, '"', total - (sizeof(PREFIX) - 1));
    if (end && end > b64) {
      DWORD n = 0, len = (DWORD)(end - b64);
      if (CryptStringToBinaryA(b64, len, CRYPT_STRING_BASE64, nullptr, &n, nullptr, nullptr) && n) {
        BYTE *png = new (std::nothrow) BYTE[n];
        if (png && CryptStringToBinaryA(b64, len, CRYPT_STRING_BASE64, png, &n, nullptr, nullptr)) { *out = png; *outLen = n; hr = S_OK; }
        else { delete[] png; hr = E_FAIL; }
      }
    }
  }
  delete[] buf;
  return hr;
}

// PNG 바이트 → cx 안에 맞춘 32bit 프리멀티플라이 DIB
static HRESULT PngToBitmap(const BYTE *png, DWORD len, UINT cx, HBITMAP *phbmp) {
  IWICImagingFactory *f = nullptr; IStream *ms = nullptr; IWICBitmapDecoder *dec = nullptr; IWICBitmapFrameDecode *fr = nullptr;
  IWICBitmapScaler *sc = nullptr; IWICFormatConverter *cv = nullptr;
  HRESULT hr = CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&f));
  if (SUCCEEDED(hr)) { ms = SHCreateMemStream(png, len); hr = ms ? S_OK : E_OUTOFMEMORY; }
  if (SUCCEEDED(hr)) hr = f->CreateDecoderFromStream(ms, nullptr, WICDecodeMetadataCacheOnDemand, &dec);
  if (SUCCEEDED(hr)) hr = dec->GetFrame(0, &fr);
  UINT w = 0, h = 0;
  if (SUCCEEDED(hr)) hr = fr->GetSize(&w, &h);
  if (SUCCEEDED(hr) && (!w || !h)) hr = E_FAIL;
  UINT tw = w, th = h;
  if (SUCCEEDED(hr) && cx && (w > cx || h > cx)) {
    if (w >= h) { tw = cx; th = (UINT)((double)h * cx / w + 0.5); } else { th = cx; tw = (UINT)((double)w * cx / h + 0.5); }
    if (!tw) tw = 1; if (!th) th = 1;
  }
  IWICBitmapSource *src = fr;
  if (SUCCEEDED(hr) && (tw != w || th != h)) {
    hr = f->CreateBitmapScaler(&sc);
    if (SUCCEEDED(hr)) hr = sc->Initialize(fr, tw, th, WICBitmapInterpolationModeFant);
    if (SUCCEEDED(hr)) src = sc;
  }
  if (SUCCEEDED(hr)) hr = f->CreateFormatConverter(&cv);
  if (SUCCEEDED(hr)) hr = cv->Initialize(src, GUID_WICPixelFormat32bppPBGRA, WICBitmapDitherTypeNone, nullptr, 0, WICBitmapPaletteTypeCustom);
  if (SUCCEEDED(hr)) {
    BITMAPINFO bi = {};
    bi.bmiHeader.biSize = sizeof(bi.bmiHeader); bi.bmiHeader.biWidth = (LONG)tw; bi.bmiHeader.biHeight = -(LONG)th;
    bi.bmiHeader.biPlanes = 1; bi.bmiHeader.biBitCount = 32; bi.bmiHeader.biCompression = BI_RGB;
    void *bits = nullptr;
    HBITMAP hb = CreateDIBSection(nullptr, &bi, DIB_RGB_COLORS, &bits, nullptr, 0);
    if (!hb) hr = E_OUTOFMEMORY;
    else {
      hr = cv->CopyPixels(nullptr, tw * 4, tw * 4 * th, (BYTE *)bits);
      if (SUCCEEDED(hr)) *phbmp = hb; else DeleteObject(hb);
    }
  }
  if (cv) cv->Release(); if (sc) sc->Release(); if (fr) fr->Release(); if (dec) dec->Release(); if (ms) ms->Release(); if (f) f->Release();
  return hr;
}

class EflThumb : public IInitializeWithStream, public IThumbnailProvider {
  LONG refs = 1; IStream *stream = nullptr;
public:
  EflThumb() { InterlockedIncrement(&g_refs); }
  virtual ~EflThumb() { if (stream) stream->Release(); InterlockedDecrement(&g_refs); }
  STDMETHODIMP QueryInterface(REFIID riid, void **ppv) override {
    if (!ppv) return E_POINTER;
    if (riid == IID_IUnknown || riid == IID_IInitializeWithStream_) *ppv = static_cast<IInitializeWithStream *>(this);
    else if (riid == IID_IThumbnailProvider_) *ppv = static_cast<IThumbnailProvider *>(this);
    else { *ppv = nullptr; return E_NOINTERFACE; }
    AddRef(); return S_OK;
  }
  STDMETHODIMP_(ULONG) AddRef() override { return InterlockedIncrement(&refs); }
  STDMETHODIMP_(ULONG) Release() override { LONG r = InterlockedDecrement(&refs); if (!r) delete this; return r; }
  STDMETHODIMP Initialize(IStream *st, DWORD) override {
    if (stream) return HRESULT_FROM_WIN32(ERROR_ALREADY_INITIALIZED);
    if (!st) return E_INVALIDARG;
    stream = st; stream->AddRef(); return S_OK;
  }
  STDMETHODIMP GetThumbnail(UINT cx, HBITMAP *phbmp, WTS_ALPHATYPE *pdwAlpha) override {
    if (!phbmp || !pdwAlpha) return E_POINTER;
    *phbmp = nullptr; *pdwAlpha = WTSAT_ARGB;
    if (!stream) return E_UNEXPECTED;
    BYTE *png = nullptr; DWORD len = 0;
    HRESULT hr = ReadPng(stream, &png, &len);
    if (SUCCEEDED(hr)) hr = PngToBitmap(png, len, cx, phbmp);
    delete[] png;
    return hr;
  }
};

class Factory : public IClassFactory {
public:
  STDMETHODIMP QueryInterface(REFIID riid, void **ppv) override {
    if (!ppv) return E_POINTER;
    if (riid == IID_IUnknown || riid == IID_IClassFactory) { *ppv = this; AddRef(); return S_OK; }
    *ppv = nullptr; return E_NOINTERFACE;
  }
  STDMETHODIMP_(ULONG) AddRef() override { InterlockedIncrement(&g_refs); return 2; }
  STDMETHODIMP_(ULONG) Release() override { InterlockedDecrement(&g_refs); return 1; }
  STDMETHODIMP CreateInstance(IUnknown *outer, REFIID riid, void **ppv) override {
    if (!ppv) return E_POINTER;
    *ppv = nullptr;
    if (outer) return CLASS_E_NOAGGREGATION;
    EflThumb *t = new (std::nothrow) EflThumb();
    if (!t) return E_OUTOFMEMORY;
    HRESULT hr = t->QueryInterface(riid, ppv); t->Release(); return hr;
  }
  STDMETHODIMP LockServer(BOOL lock) override { if (lock) InterlockedIncrement(&g_refs); else InterlockedDecrement(&g_refs); return S_OK; }
};
static Factory g_factory;

extern "C" {
BOOL WINAPI DllMain(HINSTANCE h, DWORD reason, LPVOID) { if (reason == DLL_PROCESS_ATTACH) DisableThreadLibraryCalls(h); return TRUE; }
STDAPI DllGetClassObject(REFCLSID clsid, REFIID riid, void **ppv) {
  if (!ppv) return E_POINTER;
  *ppv = nullptr;
  if (clsid != CLSID_EflThumb) return CLASS_E_CLASSNOTAVAILABLE;
  return g_factory.QueryInterface(riid, ppv);
}
STDAPI DllCanUnloadNow() { return g_refs == 0 ? S_OK : S_FALSE; }
}
