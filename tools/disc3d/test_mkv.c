// Test only: copies a stretch of a 3D disc into an .mkv, without re-encoding, in each of the ways such files are stored.
//   test_mkv DISC START_SECONDS PICTURES STYLE OUT.mkv     1 = as MakeMKV (mvcC after avcC)  2 = block addition mapping, block groups, shortened frames  3 = settings kept in the stream
#define main disc3d_main
#include "disc3d.c"
#undef main
typedef struct { u8 *d; size_t n, cap; } Buf;
static void put_(Buf *b, const void *p, size_t n) { if (b->n + n > b->cap) b->d = need(realloc(b->d, b->cap = (b->n + n) * 2 + 1024)); memcpy(b->d + b->n, p, n); b->n += n; }
static void num_(Buf *b, i64 v, int n) { while (n--) { u8 c = v >> n * 8; put_(b, &c, 1); } }
static void id_(Buf *b, u32 id) { num_(b, id, id > 0xffffff ? 4 : id > 0xffff ? 3 : id > 0xff ? 2 : 1); }
static void el(Buf *b, u32 id, const void *p, size_t n) { id_(b, id); num_(b, (i64)n | 1ll << 56, 8); put_(b, p, n); }
static void un(Buf *b, u32 id, i64 v) { u8 t[8]; int n = 1; while (n < 8 && v >> n * 8) n++; for (int i = 0; i < n; i++) t[i] = v >> (n - 1 - i) * 8; el(b, id, t, n); }
static Buf sps, pps, ssps, dpps, now[2][16]; static int changes; static int nal_len(const u8 *n, const u8 *end) { size_t l = edge264_find_start_code(n, end - n, 0); while (l && !n[l - 1]) l--; return (int)l; }
int main(void) {
	int n; wchar_t **v = CommandLineToArgvW(GetCommandLineW(), &n); char disc[4096]; WideCharToMultiByte(CP_UTF8, 0, v[1], -1, disc, sizeof disc, NULL, NULL); int style = _wtoi(v[4]), want = _wtoi(v[3]);
	udf = udfread_init(); if (udfread_open(udf, disc) < 0) die(2, "disc"); findFilm(); measure(); openClip(0, _wtof(v[2])); FILE *f = _wfopen(v[5], L"wb"); Unit *a, *b; int going = 0, count = 0; i64 base = 0, ctime = -1; Buf cl = {0};
	while (count < want && nextPair(&a, &b)) {
		if (!going && startsGroup(a) && b) going = 1;
		if (going) {
			Buf fr = {0}; int key = 0; const Unit *u[2] = { a, b };
			for (int e = 0; e < 2; e++) if (u[e]) { const u8 *p = u[e]->data, *end = p + u[e]->len; p += edge264_find_start_code(p, end - p, 0) + 3;
				while (p < end) { size_t whole = edge264_find_start_code(p, end - p, 0); int l = nal_len(p, end), t = p[0] & 31; Buf *set = t == 7 ? &sps : t == 15 ? &ssps : t == 8 ? (e ? &dpps : &pps) : NULL;
					if (t == 5) key = 1; if (t == 7) key = 1;
					Buf *live = &now[e][t & 15]; int changed = set && live->n && (live->n != (size_t)l || memcmp(live->d, p, l)); if (set && !set->n) put_(set, p, l); if (set) { live->n = 0; put_(live, p, l); } changes += changed;
					if (l && !(style != 3 && ((set && !changed) || t == 9 || t == 24))) { num_(&fr, l, 4); put_(&fr, p, l); } p += whole + 3; } }
			if (!count) { base = a->pts - 90 * 500; Buf seg = {0}, tr = {0}, te = {0}, vi = {0}, cp = {0}, mv = {0}, inf = {0}, h = {0};
				el(&h, 0x4282, "matroska", 8); un(&h, 0x4287, 4); un(&h, 0x4285, 2); Buf o = {0}; el(&o, 0x1A45DFA3, h.d, h.n); id_(&o, 0x18538067); num_(&o, 0x01ffffffffffffffll, 8);
				un(&inf, 0x2AD7B1, 1000000); union { double d; uint64_t i; } du = { (want / (24000 / 1001.)) * 1000 + 500 }; u8 db[8]; for (int i = 0; i < 8; i++) db[i] = du.i >> (56 - 8 * i); el(&inf, 0x4489, db, 8); el(&inf, 0x4D80, "test", 4); el(&inf, 0x5741, "test", 4); el(&seg, 0x1549A966, inf.d, inf.n);
				u8 ah[6] = { 1, sps.d[1], sps.d[2], sps.d[3], 0xff, 0xe1 }; put_(&cp, ah, 6); num_(&cp, sps.n, 2); put_(&cp, sps.d, sps.n); num_(&cp, 1, 1); num_(&cp, pps.n, 2); put_(&cp, pps.d, pps.n); u8 hi[4] = { 0xfd, 0xf8, 0xf8, 0 }; put_(&cp, hi, 4);
				u8 mh[6] = { 1, ssps.d[1], ssps.d[2], ssps.d[3], 0xff, 1 }; put_(&mv, mh, 6); num_(&mv, ssps.n, 2); put_(&mv, ssps.d, ssps.n); num_(&mv, dpps.n ? 1 : 0, 1); if (dpps.n) { num_(&mv, dpps.n, 2); put_(&mv, dpps.d, dpps.n); }
				if (style == 1) { num_(&cp, mv.n + 4, 4); put_(&cp, "mvcC", 4); put_(&cp, mv.d, mv.n); }
				un(&te, 0xD7, 1); un(&te, 0x73C5, 1); un(&te, 0x83, 1); el(&te, 0x86, "V_MPEG4/ISO/AVC", 15); el(&te, 0x63A2, cp.d, cp.n); if (style != 3) un(&te, 0x23E383, 41708333); un(&vi, 0xB0, 1920); un(&vi, 0xBA, 1080); un(&vi, 0x53B8, 13); el(&te, 0xE0, vi.d, vi.n);
				if (style == 2) { Buf m = {0}, c = {0}, c1 = {0}, c2 = {0}; un(&m, 0x41E7, 0x6D766343); el(&m, 0x41ED, mv.d, mv.n); el(&te, 0x41E4, m.d, m.n); un(&c, 0x4254, 3); el(&c, 0x4255, "\0", 1); el(&c1, 0x5034, c.d, c.n); el(&c2, 0x6240, c1.d, c1.n); el(&te, 0x6D80, c2.d, c2.n); }
				el(&tr, 0xAE, te.d, te.n); el(&seg, 0x1654AE6B, tr.d, tr.n); put_(&o, seg.d, seg.n); fwrite(o.d, 1, o.n, f); }
			i64 ms = (i64)floor((a->pts - base) / 90.0 + .5); if (ctime < 0 || ms - ctime > 1500 || (key && ms - ctime > 500)) { if (cl.n) { Buf o = {0}; el(&o, 0x1F43B675, cl.d, cl.n); fwrite(o.d, 1, o.n, f); free(o.d); } cl.n = 0; ctime = ms; un(&cl, 0xE7, ms); }
			Buf bl = {0}; num_(&bl, 0x81, 1); num_(&bl, (ms - ctime) & 0xffff, 2); num_(&bl, style == 2 ? 0 : key << 7, 1); int cut = style == 2; if (cut && fr.d[0]) die(1, "cut"); put_(&bl, fr.d + cut, fr.n - cut);
			if (style == 2) { Buf g = {0}; el(&g, 0xA1, bl.d, bl.n); if (!key) { u8 r = 0xd6; el(&g, 0xFB, &r, 1); } el(&cl, 0xA0, g.d, g.n); free(g.d); } else el(&cl, 0xA3, bl.d, bl.n); free(bl.d); free(fr.d); count++;
		}
		drop(&eye[0]); if (b) drop(&eye[1]);
	}
	Buf o = {0}; el(&o, 0x1F43B675, cl.d, cl.n); fwrite(o.d, 1, o.n, f); fclose(f); fprintf(stderr, "%d pictures; %d settings changes; sizes: main %zu+%zu, second %zu+%zu, second pps %s\n", count, changes, sps.n, pps.n, ssps.n, dpps.n, dpps.n == pps.n && !memcmp(dpps.d, pps.d, pps.n) ? "same" : "different"); return 0;
}
