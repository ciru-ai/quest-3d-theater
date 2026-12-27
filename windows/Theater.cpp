// Theater.exe: the window on the computer. It starts the theater hidden, shows its page, and closes it when the window is closed.
// The page itself comes from the theater (desk/), drawn by the WebView2 that is part of Windows 11 and current Windows 10.
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <shlobj.h>
#include <shellapi.h>
#include <dwmapi.h>
#include <commctrl.h>
#include <netfw.h>
#include <string>
#include <thread>
#include <WebView2.h>
using std::string; using std::wstring;

static const wchar_t NAME[] = L"Quest 3D Theater", CLASS[] = L"Quest3DTheater";
enum { WM_LINE = WM_APP + 1, WM_ENDED };
static HWND win; static HANDLE job, server, serverIn; static ICoreWebView2Controller *controller; static ICoreWebView2 *view;
static wstring app, home, page, busy; static bool leaving;

static wstring wide(const string &s) { int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), (int)s.size(), NULL, 0); wstring w(n, 0); MultiByteToWideChar(CP_UTF8, 0, s.data(), (int)s.size(), &w[0], n); return w; }
static wstring env(const wchar_t *k) { wchar_t b[4096]; DWORD n = GetEnvironmentVariableW(k, b, 4096); return n && n < 4096 ? wstring(b, n) : L""; }
static void say(const wstring &t) { MessageBoxW(win, t.c_str(), NAME, MB_OK | MB_ICONINFORMATION); }

/* ---- The theater itself: node running server/main.mjs, in a job so that nothing can outlive this window ---- */
static void hear(HANDLE out) {
	string line; char b[4096]; DWORD n;
	while (ReadFile(out, b, sizeof b, &n, NULL) && n) for (DWORD i = 0; i < n; i++) if (b[i] == '\n') { PostMessageW(win, WM_LINE, 0, (LPARAM) new string(line)); line.clear(); } else line += b[i];
	CloseHandle(out); WaitForSingleObject(server, 5000); PostMessageW(win, WM_ENDED, 0, 0);
}
static bool start() {
	job = CreateJobObjectW(NULL, NULL); JOBOBJECT_EXTENDED_LIMIT_INFORMATION li = {}; li.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE; SetInformationJobObject(job, JobObjectExtendedLimitInformation, &li, sizeof li);
	SECURITY_ATTRIBUTES sa = { sizeof sa, NULL, TRUE }; HANDLE inR, inW, outR, outW; if (!CreatePipe(&inR, &inW, &sa, 0) || !CreatePipe(&outR, &outW, &sa, 0)) return false;
	SetHandleInformation(inW, HANDLE_FLAG_INHERIT, 0); SetHandleInformation(outR, HANDLE_FLAG_INHERIT, 0); SetEnvironmentVariableW(L"THEATER_HOSTED", L"1");
	HANDLE nul = CreateFileW(L"NUL", GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, &sa, OPEN_EXISTING, 0, NULL);
	STARTUPINFOW si = {}; si.cb = sizeof si; si.dwFlags = STARTF_USESTDHANDLES; si.hStdInput = inR; si.hStdOutput = outW; si.hStdError = nul; PROCESS_INFORMATION pi = {};
	wstring line = L"\"" + app + L"\\node.exe\" \"" + app + L"\\server\\main.mjs\"";
	BOOL ok = CreateProcessW(NULL, &line[0], NULL, NULL, TRUE, CREATE_NO_WINDOW | CREATE_SUSPENDED, NULL, app.c_str(), &si, &pi);
	CloseHandle(inR); CloseHandle(outW); CloseHandle(nul); if (!ok) return false;
	AssignProcessToJobObject(job, pi.hProcess); ResumeThread(pi.hThread); CloseHandle(pi.hThread); server = pi.hProcess; serverIn = inW; std::thread(hear, outR).detach(); return true;
}

/* ---- Windows Firewall ---- */
// Windows asks once whether the theater may be reached over the network. When that question is dismissed, it blocks the headsets without another word.
static bool reachable() {
	INetFwPolicy2 *p; if (FAILED(CoCreateInstance(__uuidof(NetFwPolicy2), NULL, CLSCTX_INPROC_SERVER, __uuidof(INetFwPolicy2), (void **)&p))) return true;
	long now = 0, open = 0; bool blocked = false; p->get_CurrentProfileTypes(&now); wstring node = app + L"\\node.exe";
	for (NET_FW_PROFILE_TYPE2 t : { NET_FW_PROFILE2_DOMAIN, NET_FW_PROFILE2_PRIVATE, NET_FW_PROFILE2_PUBLIC }) { VARIANT_BOOL on = VARIANT_TRUE; if (now & t && SUCCEEDED(p->get_FirewallEnabled(t, &on)) && !on) open |= t; }
	INetFwRules *rules; IUnknown *u; IEnumVARIANT *e; VARIANT v; ULONG n;
	if (SUCCEEDED(p->get_Rules(&rules))) { if (SUCCEEDED(rules->get__NewEnum(&u))) { if (SUCCEEDED(u->QueryInterface(IID_IEnumVARIANT, (void **)&e))) {
		for (VariantInit(&v); e->Next(1, &v, &n) == S_OK; VariantClear(&v)) {
			INetFwRule *r; if (FAILED(v.pdispVal->QueryInterface(__uuidof(INetFwRule), (void **)&r))) continue; BSTR of = NULL; wchar_t full[2048];
			if (SUCCEEDED(r->get_ApplicationName(&of)) && of && ExpandEnvironmentStringsW(of, full, 2048) && !_wcsicmp(full, node.c_str())) {
				VARIANT_BOOL on = 0; NET_FW_RULE_DIRECTION way = NET_FW_RULE_DIR_OUT; NET_FW_ACTION act = NET_FW_ACTION_BLOCK; long where = 0; r->get_Enabled(&on); r->get_Direction(&way); r->get_Action(&act); r->get_Profiles(&where);
				if (on && way == NET_FW_RULE_DIR_IN) { if (act == NET_FW_ACTION_ALLOW) open |= where & now; else if (where & now & ~open) blocked = true; }
			}
			SysFreeString(of); r->Release();
		} e->Release(); } u->Release(); } rules->Release(); }
	p->Release(); return (open & now) == now && !blocked;
}
static void netsh(const wstring &a) {
	wchar_t d[MAX_PATH]; GetSystemDirectoryW(d, MAX_PATH); wstring exe = wstring(d) + L"\\netsh.exe", line = L"\"" + exe + L"\" advfirewall firewall " + a; STARTUPINFOW si = {}; si.cb = sizeof si; PROCESS_INFORMATION pi = {};
	if (CreateProcessW(exe.c_str(), &line[0], NULL, NULL, FALSE, CREATE_NO_WINDOW, NULL, NULL, &si, &pi)) { WaitForSingleObject(pi.hProcess, 15000); CloseHandle(pi.hProcess); CloseHandle(pi.hThread); }
}
// Runs with administrator rights, after Windows has asked for them. It touches only rules about this copy of the theater, and lets in only devices on the home network.
static int letIn() {
	wstring program = L" program=\"" + app + L"\\node.exe\""; netsh(L"delete rule name=all dir=in" + program);
	netsh(L"add rule name=\"Quest 3D Theater\" dir=in action=allow protocol=TCP remoteip=localsubnet profile=any" + program); return 0;
}
static void askLetIn() {
	wchar_t me[4096]; GetModuleFileNameW(NULL, me, 4096); SHELLEXECUTEINFOW x = { sizeof x }; x.fMask = SEE_MASK_NOCLOSEPROCESS; x.hwnd = win; x.lpVerb = L"runas"; x.lpFile = me; x.lpParameters = L"--let-headsets-in";
	if (ShellExecuteExW(&x) && x.hProcess) { WaitForSingleObject(x.hProcess, 30000); CloseHandle(x.hProcess); }
}

/* ---- The page ---- */
static void fit() { RECT r; if (controller && GetClientRect(win, &r)) controller->put_Bounds(r); }
static void go() { if (view && !page.empty()) view->Navigate(page.c_str()); }
static void chooseFolder() {
	IFileOpenDialog *d; if (FAILED(CoCreateInstance(CLSID_FileOpenDialog, NULL, CLSCTX_INPROC_SERVER, IID_IFileOpenDialog, (void **)&d))) return;
	d->SetOptions(FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM); d->SetTitle(L"Choose the folder with your films"); IShellItem *item; PWSTR path;
	if (SUCCEEDED(d->Show(win)) && SUCCEEDED(d->GetResult(&item))) { if (SUCCEEDED(item->GetDisplayName(SIGDN_FILESYSPATH, &path))) { view->PostWebMessageAsString((L"folder " + wstring(path)).c_str()); CoTaskMemFree(path); } item->Release(); }
	d->Release();
}
// The few callbacks WebView2 needs, written out so that no extra library is required.
template <class I, class F> struct Callback : I {
	F f; const IID &iid; LONG refs = 1; Callback(const IID &i, F f) : f(f), iid(i) {} virtual ~Callback() {}
	HRESULT STDMETHODCALLTYPE QueryInterface(REFIID i, void **o) override { if (IsEqualIID(i, IID_IUnknown) || IsEqualIID(i, iid)) { *o = static_cast<I *>(this); AddRef(); return S_OK; } *o = NULL; return E_NOINTERFACE; }
	ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&refs); } ULONG STDMETHODCALLTYPE Release() override { LONG n = InterlockedDecrement(&refs); if (!n) delete this; return n; }
};
#define CALLBACK_CLASS(Name, Interface, A, B) template <class F> struct Name : Callback<Interface, F> { using Callback<Interface, F>::Callback; HRESULT STDMETHODCALLTYPE Invoke(A a, B b) override { return this->f(a, b); } };
CALLBACK_CLASS(OnEnvironment, ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler, HRESULT, ICoreWebView2Environment *)
CALLBACK_CLASS(OnController, ICoreWebView2CreateCoreWebView2ControllerCompletedHandler, HRESULT, ICoreWebView2Controller *)
CALLBACK_CLASS(OnMessage, ICoreWebView2WebMessageReceivedEventHandler, ICoreWebView2 *, ICoreWebView2WebMessageReceivedEventArgs *)
CALLBACK_CLASS(OnTitle, ICoreWebView2DocumentTitleChangedEventHandler, ICoreWebView2 *, IUnknown *)
CALLBACK_CLASS(OnLeave, ICoreWebView2NavigationStartingEventHandler, ICoreWebView2 *, ICoreWebView2NavigationStartingEventArgs *)
CALLBACK_CLASS(OnWindow, ICoreWebView2NewWindowRequestedEventHandler, ICoreWebView2 *, ICoreWebView2NewWindowRequestedEventArgs *)
template <template <class> class C, class F> static C<F> *make(const IID &i, F f) { return new C<F>(i, f); }

static HRESULT ready(HRESULT hr, ICoreWebView2Controller *c) {
	if (FAILED(hr) || !c) { say(L"The window could not be opened. Restarting the computer usually fixes this."); busy.clear(); PostMessageW(win, WM_CLOSE, 0, 0); return S_OK; }
	controller = c; c->AddRef(); c->get_CoreWebView2(&view); EventRegistrationToken t;
	ICoreWebView2Controller2 *c2; if (SUCCEEDED(c->QueryInterface(IID_ICoreWebView2Controller2, (void **)&c2))) { c2->put_DefaultBackgroundColor({ 255, 5, 6, 5 }); c2->Release(); }
	ICoreWebView2Settings *s; view->get_Settings(&s); s->put_AreDefaultContextMenusEnabled(FALSE); s->put_IsStatusBarEnabled(FALSE); s->put_IsZoomControlEnabled(FALSE); s->put_AreDevToolsEnabled(FALSE); s->Release();
	view->add_WebMessageReceived(make<OnMessage>(IID_ICoreWebView2WebMessageReceivedEventHandler, [](ICoreWebView2 *, ICoreWebView2WebMessageReceivedEventArgs *a) { PWSTR m; if (SUCCEEDED(a->TryGetWebMessageAsString(&m))) { if (!wcscmp(m, L"folder")) chooseFolder(); else if (!wcscmp(m, L"let in")) askLetIn(); if (!wcscmp(m, L"let in") || !wcscmp(m, L"reachable")) view->PostWebMessageAsString(reachable() ? L"reachable yes" : L"reachable no"); CoTaskMemFree(m); } return S_OK; }), &t);
	view->add_DocumentTitleChanged(make<OnTitle>(IID_ICoreWebView2DocumentTitleChangedEventHandler, [](ICoreWebView2 *v, IUnknown *) { PWSTR m; if (SUCCEEDED(v->get_DocumentTitle(&m))) { SetWindowTextW(win, m); CoTaskMemFree(m); } return S_OK; }), &t);
	// This window only ever shows the theater.
	view->add_NavigationStarting(make<OnLeave>(IID_ICoreWebView2NavigationStartingEventHandler, [](ICoreWebView2 *, ICoreWebView2NavigationStartingEventArgs *a) { PWSTR u; if (SUCCEEDED(a->get_Uri(&u))) { if (page != u) a->put_Cancel(TRUE); CoTaskMemFree(u); } return S_OK; }), &t);
	view->add_NewWindowRequested(make<OnWindow>(IID_ICoreWebView2NewWindowRequestedEventHandler, [](ICoreWebView2 *, ICoreWebView2NewWindowRequestedEventArgs *a) { a->put_Handled(TRUE); return S_OK; }), &t);
	fit(); go(); return S_OK;
}
static void openView() {
	auto h = make<OnEnvironment>(IID_ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler, [](HRESULT hr, ICoreWebView2Environment *e) {
		if (FAILED(hr) || !e) return ready(E_FAIL, NULL);
		auto c = make<OnController>(IID_ICoreWebView2CreateCoreWebView2ControllerCompletedHandler, ready); e->CreateCoreWebView2Controller(win, c); c->Release(); return S_OK; });
	HRESULT hr = CreateCoreWebView2EnvironmentWithOptions(NULL, (home + L"\\window").c_str(), NULL, h); h->Release();
	if (FAILED(hr)) { say(L"This needs Microsoft Edge WebView2, which this computer does not have yet. The download page opens now. Install it, then start the theater again."); ShellExecuteW(NULL, L"open", L"https://developer.microsoft.com/microsoft-edge/webview2/#download", NULL, NULL, SW_SHOW); busy.clear(); PostMessageW(win, WM_CLOSE, 0, 0); }
}

/* ---- The window ---- */
static void leave() {
	if (leaving) return; leaving = true; WINDOWPLACEMENT p = { sizeof p }; if (GetWindowPlacement(win, &p)) WritePrivateProfileStructW(L"window", L"place", &p, sizeof p, (home + L"\\window.ini").c_str());
	ShowWindow(win, SW_HIDE); SetThreadExecutionState(ES_CONTINUOUS);
	// Closing its input asks the theater to finish: it stops converting, clears up and saves everyone's place. Then the job ends whatever is left.
	if (serverIn) { CloseHandle(serverIn); serverIn = NULL; } if (server) WaitForSingleObject(server, 6000);
	if (controller) controller->Close(); CloseHandle(job); DestroyWindow(win);
}
static LRESULT CALLBACK handle(HWND w, UINT m, WPARAM a, LPARAM b) {
	switch (m) {
	case WM_SIZE: if (controller) controller->put_IsVisible(a != SIZE_MINIMIZED); fit(); return 0;
	case WM_MOVE: if (controller) controller->NotifyParentWindowPositionChanged(); return 0;
	case WM_SETFOCUS: if (controller) controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC); return 0;
	case WM_GETMINMAXINFO: { UINT d = GetDpiForWindow(w); ((MINMAXINFO *)b)->ptMinTrackSize = { MulDiv(860, d, 96), MulDiv(600, d, 96) }; return 0; }
	case WM_DPICHANGED: { RECT *r = (RECT *)b; SetWindowPos(w, NULL, r->left, r->top, r->right - r->left, r->bottom - r->top, SWP_NOZORDER | SWP_NOACTIVATE); return 0; }
	case WM_ERASEBKGND: { RECT r; GetClientRect(w, &r); HBRUSH k = CreateSolidBrush(RGB(5, 6, 5)); FillRect((HDC)a, &r, k); DeleteObject(k); return 1; }
	case WM_LINE: {
		string *s = (string *)b; if (!s->empty() && s->back() == '\r') s->pop_back();
		if (!s->compare(0, 5, "open ")) { page = wide(s->substr(5)); go(); }
		else if (!s->compare(0, 5, "busy ")) busy = wide(s->substr(5));
		else if (!s->compare(0, 6, "awake ")) SetThreadExecutionState(ES_CONTINUOUS | (s->back() == '1' ? ES_SYSTEM_REQUIRED : 0));
		delete s; return 0; }
	case WM_ENDED: if (!leaving) { say(L"The theater stopped unexpectedly. What happened is written in " + home + L"\\theater.log"); leave(); } return 0;
	case WM_CLOSE:
		static bool asking; if (asking) return 0;
		if (!busy.empty() && !leaving) {
			TASKDIALOG_BUTTON b[] = { { IDYES, L"Close the theater" }, { IDNO, L"Keep it open" } }; TASKDIALOGCONFIG c = { sizeof c }; int picked = IDYES;
			c.hwndParent = w; c.dwFlags = TDF_ALLOW_DIALOG_CANCELLATION | TDF_POSITION_RELATIVE_TO_WINDOW; c.pszWindowTitle = NAME; c.pszMainInstruction = L"Close the theater?"; c.pszContent = busy.c_str(); c.cButtons = 2; c.pButtons = b; c.nDefaultButton = IDNO;
			asking = true; HRESULT hr = TaskDialogIndirect(&c, &picked, NULL, NULL); asking = false; if (SUCCEEDED(hr) && picked != IDYES) return 0;
		}
		leave(); return 0;
	case WM_QUERYENDSESSION: return TRUE;
	case WM_ENDSESSION: if (a) leave(); return 0;
	case WM_DESTROY: PostQuitMessage(0); return 0;
	}
	return DefWindowProcW(w, m, a, b);
}
int WINAPI wWinMain(HINSTANCE me, HINSTANCE, PWSTR args, int how) {
	wchar_t f[4096]; GetModuleFileNameW(NULL, f, 4096); *wcsrchr(f, L'\\') = 0; app = wstring(f) + L"\\app";
	if (args && !wcscmp(args, L"--let-headsets-in")) return letIn();
	// One theater at a time: starting it again brings the open window to the front.
	CreateMutexW(NULL, TRUE, L"Local\\Quest3DTheater"); if (GetLastError() == ERROR_ALREADY_EXISTS) { HWND o = FindWindowW(CLASS, NULL); if (o) { if (IsIconic(o)) ShowWindow(o, SW_RESTORE); SetForegroundWindow(o); } return 0; }
	home = env(L"THEATER_HOME"); if (home.empty()) home = env(L"LOCALAPPDATA") + L"\\" + NAME; SHCreateDirectoryExW(NULL, home.c_str(), NULL);
	CoInitializeEx(NULL, COINIT_APARTMENTTHREADED); INITCOMMONCONTROLSEX cc = { sizeof cc, ICC_STANDARD_CLASSES }; InitCommonControlsEx(&cc); SetCurrentProcessExplicitAppUserModelID(L"Quest3DTheater");
	WNDCLASSEXW c = { sizeof c }; c.lpfnWndProc = handle; c.hInstance = me; c.lpszClassName = CLASS; c.hIcon = LoadIconW(me, MAKEINTRESOURCEW(1)); c.hIconSm = (HICON)LoadImageW(me, MAKEINTRESOURCEW(1), IMAGE_ICON, GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), 0); c.hCursor = LoadCursorW(NULL, (LPCWSTR)IDC_ARROW); RegisterClassExW(&c);
	UINT d = GetDpiForSystem(); win = CreateWindowExW(0, CLASS, NAME, WS_OVERLAPPEDWINDOW, CW_USEDEFAULT, CW_USEDEFAULT, MulDiv(1280, d, 96), MulDiv(840, d, 96), NULL, NULL, me, NULL);
	BOOL dark = TRUE; DwmSetWindowAttribute(win, 20 /* dark title bar */, &dark, sizeof dark);
	WINDOWPLACEMENT p = {}; if (GetPrivateProfileStructW(L"window", L"place", &p, sizeof p, (home + L"\\window.ini").c_str()) && p.length == sizeof p && MonitorFromRect(&p.rcNormalPosition, MONITOR_DEFAULTTONULL)) { p.showCmd = p.showCmd == SW_SHOWMAXIMIZED ? SW_SHOWMAXIMIZED : SW_SHOWNORMAL; SetWindowPlacement(win, &p); } else ShowWindow(win, how);
	if (!start()) { say(L"Some of the theater's files are missing. Unpack the whole download into one folder, then start Theater.exe from there."); return 1; }
	openView(); MSG m; while (GetMessageW(&m, NULL, 0, 0) > 0) { TranslateMessage(&m); DispatchMessageW(&m); }
	return 0;
}
