// disc3d: reads a 3D Blu-ray (disc image or folder) or an MVC .mkv, decodes both eyes, and hands ffmpeg one side-by-side picture.
//   disc3d info DISC                          what is on it, as JSON
//   disc3d frames DISC START_SECONDS COUNT    raw side-by-side I420 pictures on stdout
//   disc3d encode DISC PROGRAM ARGS...        runs ffmpeg with the whole film arriving on its standard input
// Exit codes: 2 not a disc this can read, 3 no 3D film on it, 4 still encrypted, 5 ffmpeg stopped early, 6 the decoder locked up (damaged file; DISC3D_THREADS=1 avoids that).
#define WIN32_LEAN_AND_MEAN
#define _FILE_OFFSET_BITS 64
#include <windows.h>
#include <shellapi.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <io.h>
#include <fcntl.h>
#include <process.h>
#include "edge264/edge264.h"
#include "libudfread/src/udfread.h"
typedef uint8_t u8; typedef uint32_t u32; typedef int64_t i64;
static void die(int code, const char *msg) { fprintf(stderr, "disc3d: %s\n", msg); exit(code); }
static void *need(void *p) { if (!p) die(1, "out of memory"); return p; }
static u32 be32(const u8 *p) { return (u32)p[0] << 24 | p[1] << 16 | p[2] << 8 | p[3]; }
static u32 be16(const u8 *p) { return p[0] << 8 | p[1]; }

/* ---- Files, inside a disc image or a plain folder ---- */
static udfread *udf; static wchar_t root[4096];
typedef struct { UDFFILE *u; FILE *f; i64 size; } File;
static wchar_t *widePath(const char *rel) { static wchar_t w[8192]; char t[1024]; snprintf(t, sizeof t, "%s", rel); for (char *c = t; *c; c++) if (*c == '/') *c = '\\'; swprintf(w, 8192, L"%ls%hs", root, t); return w; }
static int openFile(File *o, const char *rel) {
	memset(o, 0, sizeof *o);
	if (udf) { if (!(o->u = udfread_file_open(udf, rel))) return 0; o->size = udfread_file_size(o->u); return 1; }
	if (!(o->f = _wfopen(widePath(rel), L"rb"))) return 0;
	_fseeki64(o->f, 0, SEEK_END); o->size = _ftelli64(o->f); _fseeki64(o->f, 0, SEEK_SET); return 1;
}
static i64 readFile(File *o, void *buf, size_t n) { return o->u ? (i64)udfread_file_read(o->u, buf, n) : (i64)fread(buf, 1, n, o->f); }
static void seekFile(File *o, i64 at) { if (o->u) udfread_file_seek(o->u, at, UDF_SEEK_SET); else _fseeki64(o->f, at, SEEK_SET); }
static void closeFile(File *o) { if (o->u) udfread_file_close(o->u); if (o->f) fclose(o->f); memset(o, 0, sizeof *o); }
static int listPlaylists(char names[][16], int max) {
	int n = 0;
	if (udf) { UDFDIR *d = udfread_opendir(udf, "/BDMV/PLAYLIST"); struct udfread_dirent e; if (!d) return 0;
		while (n < max && udfread_readdir(d, &e)) if (strlen(e.d_name) == 10 && !_stricmp(e.d_name + 5, ".mpls")) strcpy(names[n++], e.d_name);
		udfread_closedir(d); return n; }
	struct _wfinddata64_t e; intptr_t h = _wfindfirst64(widePath("/BDMV/PLAYLIST/*.mpls"), &e); if (h < 0) return 0;
	do if (n < max && wcslen(e.name) == 10) snprintf(names[n++], 16, "%ls", e.name); while (!_wfindnext64(h, &e));
	_findclose(h); return n;
}

/* ---- Which playlist is the film ---- */
typedef struct { char name[6]; u32 in, out; } Clip;                       // times in 45 kHz ticks
typedef struct { char file[16]; int n, baseRight; double seconds; Clip clip[512]; } Playlist;
static Playlist film;
static int hasSsif(const char *clip) { char p[64]; File f; snprintf(p, sizeof p, "/BDMV/STREAM/SSIF/%s.ssif", clip); if (!openFile(&f, p)) return 0; closeFile(&f); return 1; }
static int readPlaylist(const char *file, Playlist *pl) {
	char path[64]; File f; snprintf(path, sizeof path, "/BDMV/PLAYLIST/%s", file); if (!openFile(&f, path)) return 0;
	if (f.size < 64 || f.size > 4 << 20) { closeFile(&f); return 0; }
	size_t len = f.size; u8 *b = need(calloc(1, len + 64)); i64 got = readFile(&f, b, len); closeFile(&f);
	int ok = 0; memset(pl, 0, sizeof *pl); snprintf(pl->file, sizeof pl->file, "%s", file);
	if (got != (i64)len || memcmp(b, "MPLS", 4)) goto out;
	pl->baseRight = b[56] >> 4 & 1;                                       // the main stream is the right eye on some discs
	size_t p = be32(b + 8); if (p + 10 > len) goto out;
	int n = be16(b + p + 6); p += 10;
	for (int i = 0; i < n && pl->n < 512; i++) {
		if (p + 22 > len) goto out;
		Clip *c = &pl->clip[pl->n]; memcpy(c->name, b + p + 2, 5); c->in = be32(b + p + 14); c->out = be32(b + p + 18);
		for (int k = 0; k < pl->n; k++) if (!memcmp(pl->clip[k].name, c->name, 5)) goto out;   // looping menus and decoys
		if (c->out <= c->in || !hasSsif(c->name)) goto out;
		pl->seconds += (c->out - c->in) / 45000.0; pl->n++; p += 2 + be16(b + p);
	}
	ok = pl->n > 0;
out: free(b); return ok;
}
static void findFilm(void) {
	static char names[2000][16]; int n = listPlaylists(names, 2000); if (!n) die(2, "no Blu-ray film found in this file");
	Playlist *t = need(malloc(sizeof *t));
	for (int i = 0; i < n; i++) if (readPlaylist(names[i], t) && (t->seconds > film.seconds + 1 || (fabs(t->seconds - film.seconds) <= 1 && t->n < film.n))) film = *t;
	free(t); if (!film.n) die(3, "no 3D film on this disc");
}

/* ---- Two streams of pictures out of the interleaved file ---- */
typedef struct { i64 pts; u8 *data; size_t len, cap; int key; } Unit;
typedef struct { Unit *u; size_t head, count, cap; Unit open; int busy; } Queue;
static File src; static Queue eye[2]; static u8 chunk[192 * 4096]; static int ended; static i64 packets, lost;
static Unit *at(Queue *q, size_t i) { return &q->u[(q->head + i) % q->cap]; }
static void finish(Queue *q) {
	if (!q->busy) return; q->busy = 0;
	if (q->count == q->cap) { size_t cap = q->cap ? q->cap * 2 : 256; Unit *n = need(malloc(cap * sizeof *n)); for (size_t i = 0; i < q->count; i++) n[i] = *at(q, i); free(q->u); q->u = n; q->cap = cap; q->head = 0; }
	q->count++; *at(q, q->count - 1) = q->open; memset(&q->open, 0, sizeof q->open);
}
static void drop(Queue *q) { free(at(q, 0)->data); q->head = (q->head + 1) % q->cap; q->count--; }
static void add(Queue *q, const u8 *p, size_t n) {
	Unit *o = &q->open; if (!q->busy) return;
	if (o->len + n + 64 > o->cap) { o->cap = (o->len + n + 64) * 2 + 65536; o->data = need(realloc(o->data, o->cap)); }
	memcpy(o->data + o->len, p, n); o->len += n; memset(o->data + o->len, 0, 64);
}
static void readMore(void) {
	i64 got = readFile(&src, chunk, sizeof chunk); if (got < 192) { ended = 1; finish(&eye[0]); finish(&eye[1]); return; }
	for (u8 *k = chunk; k + 192 <= chunk + got; k += 192) {
		const u8 *t = k + 4, *end = t + 188; packets++;
		if (t[0] != 0x47 || t[3] >> 6) { if (++lost > 2000 && lost * 4 > packets) die(4, "this disc copy is still encrypted"); continue; }
		int pid = (t[1] & 31) << 8 | t[2]; if (pid != 0x1011 && pid != 0x1012) continue;
		Queue *q = &eye[pid & 1 ? 0 : 1]; const u8 *p = t + 4; if (t[3] & 32) p += 1 + t[4]; if (!(t[3] & 16) || p >= end) continue;
		if (t[1] & 64) {
			finish(q); if (end - p < 14 || p[0] || p[1] || p[2] != 1) continue;
			i64 pts = p[7] & 128 ? (i64)(p[9] >> 1 & 7) << 30 | (i64)(be16(p + 10) >> 1) << 15 | be16(p + 12) >> 1 : -1;
			q->busy = 1; q->open.pts = pts; p += 9 + p[8]; if (p >= end) continue;
		}
		add(q, p, end - p);
	}
}
/* ---- The same, from a Matroska file: one block holds both eyes ---- */
static struct { int on, track, lengthSize, twoEyes, skipped; i64 first, blocks, time, scale, frame; double seconds; u8 *sets, *front; size_t setsLen, frontLen; } mkv;
static u8 *mbuf; static size_t mlen, mpos; static i64 mbase; static wchar_t mkvPath[4096];
#define MBUF (8u << 20)
static i64 where(void) { return mbase + (i64)mpos; }
static void go(i64 at) { if (at >= mbase && at <= mbase + (i64)mlen) { mpos = at - mbase; return; } seekFile(&src, at); mbase = at; mlen = mpos = 0; }
static int byte(void) { if (mpos == mlen) { mbase += mlen; mpos = 0; i64 n = readFile(&src, mbuf, MBUF); mlen = n > 0 ? n : 0; if (!mlen) return -1; } return mbuf[mpos++]; }
static int bytes(u8 *d, size_t n) { while (n) { if (mpos == mlen) { int c = byte(); if (c < 0) return 0; *d++ = c; n--; continue; } size_t k = min(n, mlen - mpos); memcpy(d, mbuf + mpos, k); mpos += k; d += k; n -= k; } return 1; }
// Element header: its id, and its size (-1 when the writer left it open).
static int element(u32 *id, i64 *size) {
	int c = byte(); if (c <= 0) return 0; int n = 1; while (!(c & 0x80 >> (n - 1))) n++; if (n > 4) return 0; *id = c; while (--n) { if ((c = byte()) < 0) return 0; *id = *id << 8 | c; }
	c = byte(); if (c <= 0) return 0; n = 1; while (!(c & 0x80 >> (n - 1))) n++; u8 mask = 0xff >> n; i64 v = c & mask; int open = v == mask; while (--n) { if ((c = byte()) < 0) return 0; open &= c == 255; v = v << 8 | c; }
	*size = open ? -1 : v; return 1;
}
typedef struct { const u8 *p, *end; u32 id; const u8 *d; size_t n; } Item;    // walks elements already in memory
static int item(Item *w) {
	const u8 *p = w->p; if (p >= w->end || !*p) return 0; int n = 1; while (!(*p & 0x80 >> (n - 1))) n++; if (n > 4 || p + n >= w->end) return 0; for (w->id = 0; n--;) w->id = w->id << 8 | *p++;
	if (!*p) return 0; n = 1; while (!(*p & 0x80 >> (n - 1))) n++; if (p + n > w->end) return 0; i64 v = *p++ & (0xff >> n); while (--n) v = v << 8 | *p++;
	if (v > w->end - p) return 0; w->d = p; w->n = v; w->p = p + v; return 1;
}
static i64 number(const Item *w) { i64 v = 0; for (size_t i = 0; i < w->n && i < 8; i++) v = v << 8 | w->d[i]; return v; }
static double real(const Item *w) { if (w->n == 4) { union { u32 i; float f; } u = { be32(w->d) }; return u.f; } union { uint64_t i; double f; } u = { (uint64_t)number(w) }; return w->n == 8 ? u.f : 0; }
static void keepSet(const u8 *p, size_t n) { mkv.sets = need(realloc(mkv.sets, mkv.setsLen + n + 3)); memcpy(mkv.sets + mkv.setsLen, "\0\0\1", 3); memcpy(mkv.sets + mkv.setsLen + 3, p, n); mkv.setsLen += n + 3; }
// Stream settings, laid out alike for the main eye (avcC) and the second one (mvcC).
static void keepSets(const u8 *p, const u8 *end, int main) {
	if (end - p < 7 || p[0] != 1) return; if (main) mkv.lengthSize = (p[4] & 3) + 1; int n = p[5] & (main ? 31 : 127); p += 6;
	for (int k = 0; k < 2; k++) { while (n--) { if (end - p < 2 || end - p < 2 + (i64)be16(p)) return; keepSet(p + 2, be16(p)); p += 2 + be16(p); } if (k || p >= end) return; n = *p++; }
}
static void readTracks(const u8 *b, size_t len) {
	Item t = { b, b + len }; while (item(&t)) if (t.id == 0xAE) {
		int num = 0, type = 0, avc = 0, mode = 0, squeezed = 0; i64 frame = 0; Item priv = {0}, second = {0}, front = {0}, e = { t.d, t.d + t.n };
		while (item(&e)) {
			Item c = { e.d, e.d + e.n };
			if (e.id == 0xD7) num = number(&e); else if (e.id == 0x83) type = number(&e); else if (e.id == 0x86) avc = e.n >= 15 && !memcmp(e.d, "V_MPEG4/ISO/AVC", 15);
			else if (e.id == 0x63A2) priv = e; else if (e.id == 0x23E383) frame = number(&e);
			else if (e.id == 0xE0) { while (item(&c)) if (c.id == 0x53B8) mode = number(&c); }
			else if (e.id == 0x41E4) { u32 kind = 0; Item x = {0}; while (item(&c)) { if (c.id == 0x41E7) kind = number(&c); else if (c.id == 0x41ED) x = c; } if (kind == 0x6D766343) second = x; }
			else if (e.id == 0x6D80) while (item(&c)) { Item g = { c.d, c.d + c.n }; while (item(&g)) if (g.id == 0x5034) { Item z = { g.d, g.d + g.n }; int how = 0; while (item(&z)) if (z.id == 0x4254) how = number(&z); else if (z.id == 0x4255) front = z; if (how != 3) squeezed = 1; } }
		}
		if (type != 1 || !avc || !priv.n || squeezed || mkv.track) continue;
		mkv.track = num; mkv.frame = frame; film.baseRight = mode == 14; keepSets(priv.d, priv.d + priv.n, 1);
		if (front.n) { mkv.front = need(malloc(front.n)); memcpy(mkv.front, front.d, mkv.frontLen = front.n); }
		if (!second.n) for (size_t i = 11; i + 14 < priv.n; i++) if (!memcmp(priv.d + i, "mvcC", 4)) { second.d = priv.d + i + 4; second.n = priv.n - i - 4; break; }
		if (second.n) { mkv.twoEyes = 1; keepSets(second.d, second.d + second.n, 0); }
	}
}
static void block(i64 size, int simple) {
	static u8 *b; static size_t cap; if (size < 5 || size > 256 << 20) { ended = 1; return; } if ((size_t)size + 64 > cap) b = need(realloc(b, cap = size * 2 + 64)); if (!bytes(b, size)) { ended = 1; return; }
	const u8 *p = b, *end = b + size; int n = 1; while (n < 8 && !(*p & 0x80 >> (n - 1))) n++; i64 num = *p++ & (0xff >> n); while (--n) num = num << 8 | *p++; if (num != mkv.track) return;
	i64 at = mkv.time + (int16_t)be16(p); int key = simple && p[2] & 0x80; if (p[2] & 6) { mkv.skipped++; return; } p += 3;
	Queue *q = &eye[0]; q->busy = 1; q->open.pts = (i64)floor(at * (double)mkv.scale * 9 / 100000 + .5);
	if (!mkv.blocks++) add(q, mkv.sets, mkv.setsLen); const u8 *body = p; static u8 *whole; static size_t wcap;
	if (mkv.frontLen) { size_t k = mkv.frontLen + (end - p); if (k > wcap) whole = need(realloc(whole, wcap = k * 2)); memcpy(whole, mkv.front, mkv.frontLen); memcpy(whole + mkv.frontLen, p, end - p); body = whole; end = whole + k; }
	for (p = body; end - p > mkv.lengthSize;) { size_t len = 0; for (int i = 0; i < mkv.lengthSize; i++) len = len << 8 | *p++; if (!len) continue; if (len > (size_t)(end - p)) { lost++; break; } int t = p[0] & 31; if (t == 20) mkv.twoEyes = 1; if (t == 5) key = 1; add(q, (const u8 *)"\0\0\1", 3); add(q, p, len); p += len; }
	q->open.key = key; finish(q);
}
static void readBlock(void) {
	u32 id; i64 size; size_t had = eye[0].count;
	while (!ended && eye[0].count == had) {
		if (!element(&id, &size)) { ended = 1; return; }
		if (id == 0x18538067 || id == 0x1F43B675 || id == 0xA0) continue;     // look inside the file, a cluster, a block group
		if (size < 0) { ended = 1; return; }
		if (id == 0xE7) { u8 t[8]; Item w = { .d = t, .n = size }; if (size > 8 || !bytes(t, size)) { ended = 1; return; } mkv.time = number(&w); }
		else if (id == 0xA3 || id == 0xA1) block(size, id == 0xA3); else go(where() + size);
	}
}
static int openMkv(void) {
	if (!(src.f = _wfopen(mkvPath, L"rb"))) return 0; _fseeki64(src.f, 0, SEEK_END); src.size = _ftelli64(src.f); mbuf = need(malloc(MBUF)); go(0); seekFile(&src, 0);
	u32 id; i64 size; if (!element(&id, &size) || id != 0x1A45DFA3 || size < 0) return 0; go(where() + size); mkv.scale = 1000000; double length = 0;
	while (element(&id, &size)) {
		if (id == 0x18538067) continue; if (id == 0x1F43B675) break; if (size < 0 || size > src.size) return 0;
		if ((id == 0x1654AE6B || id == 0x1549A966) && size < 64 << 20) { u8 *b = need(malloc(size + 1)); if (!bytes(b, size)) return 0; if (id == 0x1654AE6B) readTracks(b, size); else { Item w = { b, b + size }; while (item(&w)) if (w.id == 0x2AD7B1) mkv.scale = number(&w); else if (w.id == 0x4489) length = real(&w); } free(b); }
		else go(where() + size);
		mkv.first = where();
	}
	if (!mkv.track || !mkv.lengthSize) return 0; mkv.on = 1; mkv.seconds = length * mkv.scale / 1e9; return 1;
}
static void toCluster(i64 from) { go(from); u32 w = 0; int c; while (w != 0x1F43B675) { if ((c = byte()) < 0) { ended = 1; return; } w = w << 8 | c; } go(where() - 4); }

static void openClip(int i, double skip) {
	if (mkv.on) { while (eye[0].count) drop(&eye[0]); ended = 0; mkv.blocks = 0; if (skip > 0) toCluster(mkv.first + (i64)((src.size - mkv.first) * (skip / film.seconds))); else go(mkv.first); return; }
	char p[64]; snprintf(p, sizeof p, "/BDMV/STREAM/SSIF/%s.ssif", film.clip[i].name); closeFile(&src); if (!openFile(&src, p)) die(2, "a film file on the disc can't be opened");
	for (int e = 0; e < 2; e++) { while (eye[e].count) drop(&eye[e]); free(eye[e].open.data); memset(&eye[e].open, 0, sizeof(Unit)); eye[e].busy = 0; }
	ended = 0; double len = (film.clip[i].out - film.clip[i].in) / 45000.0; if (skip > 0) seekFile(&src, (i64)(src.size * (skip / len)) / 6144 * 6144);
}
// The two eyes carry the same time stamps. Returns the second eye's half of the first picture waiting, or NULL if it has none.
static int nextPair(Unit **a, Unit **b) {
	if (mkv.on) { if (!eye[0].count) readBlock(); *b = NULL; if (!eye[0].count) return 0; *a = at(&eye[0], 0); return 1; }
	while (!ended && (eye[0].count < 48 || eye[1].count < 48)) readMore();
	if (!eye[0].count) return 0;
	*a = at(&eye[0], 0); *b = NULL;
	for (size_t i = 0; i < eye[1].count && i < 48; i++) if (at(&eye[1], i)->pts == (*a)->pts) { while (i--) drop(&eye[1]); *b = at(&eye[1], 0); break; }
	return 1;
}

/* ---- Decoding ---- */
static Edge264Decoder *dec; static u8 *pic; static size_t picSize; static int W, H, out = 1;
static double tick;                                                      // 90 kHz ticks per picture
static i64 written, limit = -1, repeated, flat, damaged, clipStart, refused; static int clipNow, stopped;
static void put(void) { for (size_t n = 0; n < picSize;) { int r = _write(out, pic + n, (unsigned)min(picSize - n, 1u << 24)); if (r <= 0) { stopped = 1; return; } n += r; } written++; if (limit > 0 && written >= limit) stopped = 1; }
static void plane(u8 *d, int stride, const u8 *s, int from, int w, int h) { for (int y = 0; y < h; y++) memcpy(d + (size_t)y * stride, s + (size_t)y * from, w); }
static void show(const Edge264Frame *f) {
	if (!pic) { W = f->fmt.width; H = f->fmt.height; picSize = (size_t)W * 2 * H * 3 / 2; pic = need(calloc(1, picSize)); }
	if (f->fmt.width != W || f->fmt.height != H) return;
	i64 pts = (i64)(intptr_t)f->frame_ref - 1, in = (i64)film.clip[clipNow].in * 2, end = (i64)film.clip[clipNow].out * 2;
	if (tick > 0 && limit < 0) {                                          // keep to the disc's own clock, so sound never drifts
		if (pts < in - tick / 2 || pts >= end) return;
		i64 due = clipStart + (i64)floor((pts - in) / tick + .5); if (due < written) return;
		while (written < due && !stopped) { repeated++; put(); }
	}
	int two = f->samples_mvc[0] != NULL; if (!two) flat++; if (f->frame_flags & (EDGE264_FRM_CONCEALED | EDGE264_FRM_BADREFERENCE)) { if (damaged++ < 20) fprintf(stderr, "damaged picture at %.3f s\n", (pts - in) / 90000.0 + clipStart * tick / 90000); }
	const u8 *const *left = f->samples, *const *right = two ? f->samples_mvc : f->samples; if (film.baseRight) { const u8 *const *t = left; left = right; right = t; }
	u8 *cb = pic + (size_t)W * 2 * H, *cr = cb + (size_t)W * H / 2; int a = f->fmt.stride_luma, c = f->fmt.stride_chroma;
	plane(pic, W * 2, left[0], a, W, H); plane(pic + W, W * 2, right[0], a, W, H);
	plane(cb, W, left[1], c, W / 2, H / 2); plane(cb + W / 2, W, right[1], c, W / 2, H / 2);
	plane(cr, W, left[2], c, W / 2, H / 2); plane(cr + W / 2, W, right[2], c, W / 2, H / 2); put();
}
static i64 shown;
static void collect(void) { Edge264Frame f; while (!stopped && !edge264_get_frame(dec, &f)) { shown++; show(&f); } }
static int trace;                                                        // DISC3D_TRACE=n: say what happened to the first n pieces
static volatile LONG64 busySince;                                         // when the decoder was last handed something, 0 when it isn't working
static DWORD WINAPI watch(void *x) { for (;; Sleep(500)) { LONG64 t = busySince; if (t && (LONG64)GetTickCount64() - t > 20000) { fprintf(stderr, "disc3d: decoder locked up\n"); fflush(stderr); TerminateProcess(GetCurrentProcess(), 6); } } }
static void feed(Unit *u) {
	const u8 *n = u->data, *end = n + u->len; n += edge264_find_start_code(n, end - n, 0) + 3;
	while (n < end && !stopped) {
		size_t len = edge264_find_start_code(n, end - n, 0); int r, tries = 0; ULONGLONG since = 0;
		// "Full" can also mean a worker is still finishing a picture, so give it time (up to three seconds) before giving up on this piece.
		do { i64 before = shown; busySince = GetTickCount64(); r = edge264_decode_nal(dec, n, len, NULL, (void *)(intptr_t)(u->pts + 1)); busySince = 0; collect(); if (r < EDGE264_FULL) break; if (shown != before) { tries = 0; continue; } if (!tries++) since = GetTickCount64(); if (tries > 4) Sleep(1); } while ((r == EDGE264_FULL || r == EDGE264_DRAINFORMAT || r == EDGE264_WOULDBLOCK) && (tries < 5 || GetTickCount64() - since < 3000) && !stopped);
		if (trace) { trace--; fprintf(stderr, "piece type %d size %zu time %lld -> %d after %d tries, %lld shown\n", n[0] & 31, len, u->pts, r, tries, shown); }
		if (r == EDGE264_BADSTREAM || r >= EDGE264_FULL) refused++;
		n += len + 3;
	}
}
static int startsGroup(const Unit *u) { const u8 *n = u->data, *end = n + u->len; while ((n += edge264_find_start_code(n, end - n, 0) + 3) < end) if ((n[0] & 31) == 7) return 1; return 0; }
static void play(double from) {
	const char *tr = getenv("DISC3D_TRACE"), *th = getenv("DISC3D_THREADS"); trace = tr ? atoi(tr) : 0; Edge264Settings s = { .n_threads = th ? atoi(th) : 4 }; if (edge264_open(&dec, &s)) die(1, "decoder did not start"); CreateThread(NULL, 0, watch, NULL, 0, NULL);
	for (clipNow = 0; clipNow < film.n && !stopped; clipNow++) {
		double len = (film.clip[clipNow].out - film.clip[clipNow].in) / 45000.0; if (from >= len) { from -= len; continue; }
		openClip(clipNow, from); int waiting = from > 0; from = 0; Unit *a, *b;
		while (!stopped && nextPair(&a, &b)) {
			if (waiting && (mkv.on ? a->key : startsGroup(a) && b)) waiting = 0;
			if (!waiting) { feed(a); if (b) feed(b); }
			drop(&eye[0]); if (b) drop(&eye[1]);
		}
		if (!stopped) { busySince = GetTickCount64(); edge264_end_stream(dec); busySince = 0; collect(); }
		if (tick > 0) clipStart += (i64)floor(len * 90000 / tick + .5);
	}
	if (limit < 0 && pic && !mkv.on) while (written < clipStart && !stopped) { repeated++; put(); }
	edge264_close(&dec);
}
// Picture rate, from the time stamps of the first pictures.
static const int RATES[][2] = { {24000, 1001}, {24, 1}, {25, 1}, {30000, 1001}, {50, 1}, {60000, 1001} }; static int rate;
static int byTime(const void *a, const void *b) { i64 x = *(const i64 *)a, y = *(const i64 *)b; return (x > y) - (x < y); }
static void measureMkv(void) {
	i64 t[240]; int n = 0; go(mkv.first); while (!ended && eye[0].count < 240) readBlock(); while (eye[0].count) { t[n++] = at(&eye[0], 0)->pts; drop(&eye[0]); }
	if (!mkv.twoEyes) die(3, "no 3D film in this file"); if (n < 24) die(3, "no pictures found"); qsort(t, n, sizeof *t, byTime);
	// Times are only kept to the millisecond, so use the stated picture length, or the average over many pictures.
	int k = n > 60 ? n - 20 : n - 1; double d = mkv.frame ? mkv.frame * 9e-5 : (double)(t[k] - t[0]) / k, best = 1e9; for (int i = 0; i < 6; i++) { double x = 90000.0 * RATES[i][1] / RATES[i][0]; if (fabs(x - d) < best) { best = fabs(x - d); rate = i; } }
	tick = 90000.0 * RATES[rate][1] / RATES[rate][0]; if (best > tick / 50) die(3, "unusual picture rate");
	film.n = 1; film.seconds = mkv.seconds > 1 ? mkv.seconds : 86400; film.clip[0].in = (u32)(t[0] / 2); film.clip[0].out = film.clip[0].in + (u32)(film.seconds * 45000) + 45000;
}
static void measure(void) {
	if (mkv.on) { measureMkv(); return; }
	openClip(0, 0); while (!ended && eye[0].count < 120) readMore(); size_t n = min(eye[0].count, 120); if (n < 10) die(lost ? 4 : 3, lost ? "this disc copy is still encrypted" : "no pictures found");
	i64 lo = INT64_MAX, hi = 0; for (size_t i = 0; i < n; i++) { i64 p = at(&eye[0], i)->pts; lo = min(lo, p); hi = max(hi, p); }
	double d = (double)(hi - lo) / (n - 1), best = 1e9; for (int i = 0; i < 6; i++) { double t = 90000.0 * RATES[i][1] / RATES[i][0]; if (fabs(t - d) < best) { best = fabs(t - d); rate = i; } }
	// The last few pictures may still be missing earlier-shown ones, so film rates are told apart by single steps as well.
	int odd = 0; for (size_t i = 0; i < n; i++) if ((at(&eye[0], i)->pts - lo) % 3750) odd++; if (rate < 2) rate = odd > (int)n / 2 ? 0 : 1;
	tick = 90000.0 * RATES[rate][1] / RATES[rate][0];
}

/* ---- Starting ffmpeg ---- */
static void quote(wchar_t *o, size_t max, const wchar_t *a) {
	size_t n = wcslen(o); int bs = 0; if (n + wcslen(a) * 2 + 4 > max) die(1, "command too long"); if (n) o[n++] = ' '; o[n++] = '"';
	for (; *a; a++) { if (*a == '\\') bs++; else { if (*a == '"') { while (bs-- >= 0) o[n++] = '\\'; } bs = 0; } o[n++] = *a; }
	while (bs-- > 0) o[n++] = '\\'; o[n++] = '"'; o[n] = 0;
}
static int isMkv(const wchar_t *p) { FILE *f = _wfopen(p, L"rb"); u8 b[4] = {0}; if (!f) return 0; fread(b, 1, 4, f); fclose(f); return be32(b) == 0x1A45DFA3; }
int main(void) {
	int n; wchar_t **v = CommandLineToArgvW(GetCommandLineW(), &n); if (n < 3) die(1, "disc3d info|frames|encode DISC ...");
	char disc[8192]; WideCharToMultiByte(CP_UTF8, 0, v[2], -1, disc, sizeof disc, NULL, NULL);
	DWORD kind = GetFileAttributesW(v[2]); if (kind == INVALID_FILE_ATTRIBUTES) die(2, "file not found");
	if (kind & FILE_ATTRIBUTE_DIRECTORY) swprintf(root, 4096, L"%ls", v[2]); else if (isMkv(v[2])) { wcsncpy(mkvPath, v[2], 4095); if (!openMkv()) die(3, "no 3D film in this file"); } else { udf = udfread_init(); if (!udf || udfread_open(udf, disc) < 0) die(2, "not a disc image this can read"); }
	if (!mkv.on) findFilm(); measure();
	if (!wcscmp(v[1], L"info")) {
		limit = 1; out = _open("NUL", _O_WRONLY | _O_BINARY); play(0); if (!pic) die(3, "the film could not be decoded");
		printf("{\"playlist\":%d,\"seconds\":%.3f,\"width\":%d,\"height\":%d,\"rate\":\"%d/%d\",\"twoEyes\":%s,\"baseIsRight\":%s,\"start\":%lld,\"clips\":[", atoi(film.file), film.seconds, W, H, RATES[rate][0], RATES[rate][1], flat ? "false" : "true", film.baseRight ? "true" : "false", (long long)film.clip[0].in * 2);
		for (int i = 0; i < film.n; i++) printf("%s\"%s\"", i ? "," : "", film.clip[i].name); printf("]}\n"); return 0;
	}
	if (!wcscmp(v[1], L"frames") && n >= 5) { _setmode(1, _O_BINARY); limit = _wtoi(v[4]); play(_wtof(v[3])); }
	else if (!wcscmp(v[1], L"encode") && n >= 4) {
		static wchar_t line[32000]; for (int i = 3; i < n; i++) quote(line, 32000, v[i]);
		HANDLE r, w; SECURITY_ATTRIBUTES sa = { sizeof sa, NULL, TRUE }; if (!CreatePipe(&r, &w, &sa, 32 << 20)) die(1, "no pipe"); SetHandleInformation(w, HANDLE_FLAG_INHERIT, 0);
		STARTUPINFOW si = { .cb = sizeof si, .dwFlags = STARTF_USESTDHANDLES, .hStdInput = r, .hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE), .hStdError = GetStdHandle(STD_ERROR_HANDLE) }; PROCESS_INFORMATION pi;
		// If this program is stopped, ffmpeg goes with it.
		HANDLE job = CreateJobObjectW(NULL, NULL); JOBOBJECT_EXTENDED_LIMIT_INFORMATION li = { .BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE }; SetInformationJobObject(job, JobObjectExtendedLimitInformation, &li, sizeof li);
		if (!CreateProcessW(NULL, line, NULL, NULL, TRUE, CREATE_NO_WINDOW | GetPriorityClass(GetCurrentProcess()), NULL, NULL, &si, &pi)) die(1, "ffmpeg did not start"); AssignProcessToJobObject(job, pi.hProcess); CloseHandle(r);
		out = _open_osfhandle((intptr_t)w, _O_BINARY); play(0); _close(out); DWORD code; WaitForSingleObject(pi.hProcess, INFINITE); GetExitCodeProcess(pi.hProcess, &code); if (code || stopped) { fprintf(stderr, "ffmpeg ended with %lu\n", code); exit(5); }
	} else die(1, "disc3d info|frames|encode DISC ...");
	fprintf(stderr, "{\"pictures\":%lld,\"repeated\":%lld,\"oneEyed\":%lld,\"damaged\":%lld,\"refused\":%lld,\"lostPackets\":%lld}\n", written, repeated, flat, damaged, refused, lost); return 0;
}
