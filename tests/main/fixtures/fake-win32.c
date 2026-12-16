/* Same names and signatures as the Win32 functions in src/main/win32.js, with Linux types.
   tests/main/win32-ffi.test.js compiles this and binds it with the real PROTOTYPES strings, so the
   koffi marshalling (out-params, structs by value, UTF-16 strings, BOOL as int) is exercised for real. */
#include <stdint.h>
#include <string.h>
typedef struct { int32_t left, top, right, bottom; } RECT;
typedef struct { int32_t x, y; } POINT;
typedef struct { uint32_t cbSize; RECT rcMonitor; RECT rcWork; uint32_t dwFlags; } MONITORINFO;
static int wlen(const uint16_t *s){int n=0; while(s && s[n]) n++; return n;}
intptr_t FindWindowW(const uint16_t *c, const uint16_t *t){ return c ? wlen(c)*1000 + (t?1:0) : 7; }
intptr_t FindWindowExW(intptr_t p, intptr_t a, const uint16_t *c, const uint16_t *t){ if(!c && !t){ return a < 0x30 ? a + 0x10 : 0; } return p*10 + a + (c ? wlen(c) : 0); }
intptr_t SendMessageTimeoutW(intptr_t h, uint32_t m, uintptr_t w, intptr_t l, uint32_t f, uint32_t t, uintptr_t *res){ *res = h + m + w + l + f + t; return 1; }
intptr_t SetParent(intptr_t c, intptr_t p){ return c + p; }
int SetWindowPos(intptr_t h, intptr_t a, int x, int y, int cx, int cy, uint32_t f){ return (h==5 && a==1 && x==-3 && cx==2880 && f==0x50) ? 1 : 0; }
int IsWindow(intptr_t h){ return h == 0x1234; }
int IsWindowVisible(intptr_t h){ return 0x100; } /* non-1 TRUE */
int IsZoomed(intptr_t h){ return 0; }
int IsIconic(intptr_t h){ return h < 0; }
intptr_t GetForegroundWindow(void){ return -5; }
int GetWindowRect(intptr_t h, RECT *r){ r->left=-8; r->top=-8; r->right=2888; r->bottom=1760; return 1; }
intptr_t WindowFromPoint(POINT p){ return p.x * 100000 + p.y; }
intptr_t GetAncestor(intptr_t h, uint32_t f){ return h + f; }
int GetClassNameW(intptr_t h, uint16_t *buf, int n){ const char *s="SHELLDLL_DefView"; int i=0; for(;s[i] && i<n-1;i++) buf[i]=s[i]; buf[i]=0; return i; }
int GetCursorPos(POINT *p){ p->x=300; p->y=150; return 1; }
intptr_t MonitorFromWindow(intptr_t h, uint32_t f){ return 0x6000 + f; }
intptr_t MonitorFromPoint(POINT p, uint32_t f){ return (p.x==0 && p.y==0 && f==1) ? 0x6001 : 0; }
int GetMonitorInfoW(intptr_t m, MONITORINFO *mi){ if(mi->cbSize != 40 || m != 0x6001) return 0; mi->rcMonitor=(RECT){0,0,2880,1800}; mi->rcWork=(RECT){0,0,2880,1752}; mi->dwFlags=1; return 1; }
int SystemParametersInfoW(uint32_t a, uint32_t p, const uint16_t *s, uint32_t f){ return a==0x14 && f==3 && wlen(s)==12 && s[0]=='C'; }
intptr_t GetWindowLongPtrW(intptr_t h, int i){ return i == -20 ? 0x80 : 0; }
intptr_t GetWindow(intptr_t h, uint32_t c){ return h * 10 + c; }
int SHQueryUserNotificationState(int *q){ *q = 3; return 0; }
int DwmGetWindowAttribute(intptr_t h, uint32_t a, int *v, uint32_t cb){ if(a!=14||cb!=4) return -1; *v = 2; return 0; }
uint32_t GetFileAttributesW(const uint16_t *p){ return 0xFFFFFFFF; }
int RegGetValueW(intptr_t k, const uint16_t *sub, const uint16_t *name, uint32_t f, uint32_t *type, uint32_t *data, uint32_t *size){ if(k != (intptr_t)(int32_t)0x80000001 || *size != 4 || f != 0x10 || wlen(name) != 9) return 5; *type=4; *data=1; return 0; }
