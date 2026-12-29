/*
 * Room 장면 플레이어. 포트폴리오 저장소의 src/room/scene.ts 를 JS로 옮긴 것이다.
 * 동작을 고칠 때는 두 파일을 함께 맞춘다. 저장소마다 단독으로 빌드되도록 각각 둔다.
 */
const W = 1280;
const H = 720;
const FPS = 24;
const POSES = 17;
/** 대기 한 바퀴에서 1~16번 포즈를 유지하는 프레임 수 */
const HOLD = [8, 2, 1, 3, 2, 5, 3, 3, 4, 4, 6, 8, 5, 4, 4, 7];
/** 본편에서 앞발 동작이 시작되는 프레임 */
const TAP_FRAME = { a: 138, b: 124 };
/** 옆으로 이어 그릴 때 걸레받이 선이 계속 이어지도록 맞춘 기울기 */
const SLOPE = { a: 0.33, b: 0.33, c: 0.27 };
const QUIET = 18000;
const DESKTOP = '(min-width: 768px)';
const FINE = '(hover: hover) and (pointer: fine)';
const REDUCE = '(prefers-reduced-motion: reduce)';
const el = (tag, cls) => {
    const n = document.createElement(tag);
    n.className = cls;
    return n;
};
export class RoomScene {
    root;
    o;
    ac = new AbortController();
    frame = el('div', 'scene-frame');
    ext = el('canvas', 'scene-ext');
    poster = el('img', 'scene-poster');
    intro = el('video', 'scene-video');
    loop = el('video', 'scene-video');
    canvas = el('canvas', 'scene-canvas');
    ctx;
    patch = document.createElement('canvas');
    edge = document.createElement('canvas');
    reduce = matchMedia(REDUCE);
    poses = [];
    posesReady = false;
    state = 'still';
    userPaused = false;
    offscreen = false;
    frozenAt = null;
    token = 0;
    raf = 0;
    vfc = 0;
    stamp = 0;
    last = 0;
    next = 0;
    purr = 0;
    dx = 0;
    dy = 0;
    look = null;
    drag = null;
    dist = 0;
    key = '';
    io;
    ro;
    constructor(root, o) {
        this.root = root;
        this.o = { ...o };
        this.ctx = this.canvas.getContext('2d');
        this.canvas.width = W;
        this.canvas.height = H;
        this.patch.width = this.patch.height = 208;
        this.edge.width = 1;
        this.edge.height = 180;
        this.poster.alt = '';
        this.poster.decoding = 'async';
        this.poster.draggable = false;
        for (const v of [this.intro, this.loop]) {
            v.muted = true;
            v.playsInline = true;
            v.preload = 'none';
            v.disablePictureInPicture = true;
            v.tabIndex = -1;
            v.setAttribute('aria-hidden', 'true');
        }
        this.loop.loop = true;
        this.frame.append(this.poster, this.loop, this.intro, this.canvas);
        root.append(this.ext, this.frame);
        const on = { signal: this.ac.signal };
        this.intro.addEventListener('ended', () => this.settle(), on);
        this.frame.addEventListener('pointerdown', this.down, on);
        this.frame.addEventListener('pointermove', this.move, on);
        for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'])
            this.frame.addEventListener(t, this.up, on);
        this.frame.addEventListener('pointerleave', () => { this.look = null; }, on);
        document.addEventListener('visibilitychange', this.sync, on);
        this.reduce.addEventListener('change', () => { if (this.reduce.matches)
            this.still();
        else
            this.rest(); }, on);
        // 화면 폭이 바뀌어 대기 방식(그림·영상)이 달라지면 대기부터 다시 맞춘다
        for (const q of [DESKTOP, FINE])
            matchMedia(q).addEventListener('change', () => { if (this.state !== 'still' && !this.movie())
                this.rest(); }, on);
        this.io = new IntersectionObserver(([e]) => { this.offscreen = !e.isIntersecting; this.sync(); }, { threshold: 0.02 });
        this.io.observe(root);
        this.ro = new ResizeObserver(() => this.extend());
        this.ro.observe(root);
        void this.open(o.intro && this.canAutoplay());
    }
    /* ── 밖에서 쓰는 조작 ── */
    /** 테마를 바꾸면 새 테마의 대기 장면으로 간다. 준비될 때까지 이전 그림을 유지한다 */
    setTheme(theme) {
        if (theme === this.o.theme)
            return;
        this.o.theme = theme;
        void this.open(false);
    }
    toggle() {
        if (this.state === 'still') {
            this.userPaused = false;
            void this.play(0);
            return;
        }
        this.userPaused = !this.userPaused;
        this.sync();
        this.emit();
    }
    skip() {
        if (!this.movie())
            return;
        this.userPaused = false;
        this.settle();
    }
    destroy() {
        this.token++;
        this.ac.abort();
        this.io.disconnect();
        this.ro.disconnect();
        cancelAnimationFrame(this.raf);
        this.stopEdge();
        for (const v of [this.intro, this.loop])
            this.unload(v);
        this.poses = [];
        this.ext.remove();
        this.frame.remove();
    }
    /* ── 불러오기 ── */
    url(kind) { return `${this.o.base}${this.o.scene}-${this.o.theme}-${kind}`; }
    idlePoster() { return this.url(this.o.scene === 'c' ? 'idle.webp' : '0.webp'); }
    canAutoplay() {
        const c = navigator.connection;
        return !this.reduce.matches && !c?.saveData;
    }
    /** PC 홈에서만 그림 17장으로 대기한다 */
    posed() { return this.o.scene !== 'c' && matchMedia(DESKTOP).matches && matchMedia(FINE).matches; }
    movie() { return this.state === 'intro' || this.state === 'tap'; }
    unload(v) {
        v.pause();
        v.classList.remove('on');
        if (v.src) {
            v.removeAttribute('src');
            v.load();
        }
    }
    async open(intro) {
        const id = ++this.token;
        const img = new Image();
        img.src = intro ? this.url('intro.webp') : this.idlePoster();
        try {
            await img.decode();
        }
        catch { /* 그림이 없어도 본문은 그대로 쓸 수 있다 */ }
        if (id !== this.token)
            return;
        this.poster.src = img.src;
        try {
            await this.poster.decode();
        }
        catch { /* 위와 같다 */ }
        if (id !== this.token)
            return;
        // 새 그림이 준비됐으니 이전 테마의 영상과 포즈를 걷어 낸다
        this.canvas.classList.remove('on');
        this.stopEdge();
        this.unload(this.intro);
        this.unload(this.loop);
        this.poses = [];
        this.posesReady = false;
        this.root.dataset.ready = '';
        this.extend();
        if (intro)
            await this.play(0);
        else if (this.canAutoplay())
            this.rest();
        else
            this.still();
    }
    async loadPoses() {
        if (this.poses.length)
            return;
        const id = this.token;
        const list = Array.from({ length: POSES }, (_, i) => { const m = new Image(); m.src = this.url(`${i}.webp`); return m; });
        this.poses = list;
        try {
            await Promise.all(list.map((m) => m.decode()));
        }
        catch {
            return;
        }
        if (id !== this.token)
            return;
        this.posesReady = true;
        if (this.state === 'rest')
            this.showPose();
    }
    /** 첫 프레임이 실제로 그려진 뒤에 영상을 위로 올린다 */
    reveal(v, then) {
        const id = this.token;
        const show = () => {
            if (id !== this.token)
                return;
            v.classList.add('on');
            this.root.dataset.live = '';
            then?.();
        };
        if ('requestVideoFrameCallback' in v)
            v.requestVideoFrameCallback(show);
        else
            v.addEventListener('timeupdate', show, { once: true, signal: this.ac.signal });
    }
    /** 본편 뒤: 보통은 대기 반복, 모션 줄이기에서는 정지 그림 */
    settle() { if (this.reduce.matches)
        this.still();
    else
        this.rest(); }
    /* ── 상태 ── */
    set(state) {
        this.state = state;
        this.stamp = performance.now();
        this.key = '';
        this.root.dataset.state = state;
        this.emit();
    }
    emit() { this.o.onChange?.({ state: this.state, paused: this.userPaused }); }
    still() {
        const id = this.token;
        this.intro.pause();
        this.loop.pause();
        this.userPaused = false;
        this.stopEdge();
        this.resetPointer();
        this.set('still');
        // 대기 그림이 준비된 뒤에 영상을 내려야 처음 장면이 잠깐 비치지 않는다
        const img = new Image();
        img.src = this.idlePoster();
        const swap = () => {
            if (id !== this.token || this.state !== 'still')
                return;
            this.poster.src = img.src;
            this.canvas.classList.remove('on');
            this.intro.classList.remove('on');
            this.loop.classList.remove('on');
            delete this.root.dataset.live;
            this.extend(img);
        };
        img.decode().then(swap, swap);
        this.sync();
    }
    /** 본편(at = 0) 또는 본편 속 앞발 구간을 재생한다 */
    async play(at) {
        const id = this.token;
        const tap = at > 0;
        this.resetPointer();
        this.set(tap ? 'tap' : 'intro');
        if (!this.intro.src) {
            this.intro.src = this.url('intro.mp4');
            this.intro.preload = 'auto';
        }
        if (this.intro.readyState < 1) {
            await new Promise((ok) => {
                this.intro.addEventListener('loadedmetadata', () => ok(), { once: true, signal: this.ac.signal });
                this.intro.addEventListener('error', () => ok(), { once: true, signal: this.ac.signal });
            });
            if (id !== this.token || !this.movie())
                return;
        }
        this.intro.currentTime = at;
        if (this.blocked()) {
            this.sync();
            this.reveal(this.intro, () => this.onIntroShown());
            return;
        }
        try {
            const started = this.intro.play();
            this.reveal(this.intro, () => this.onIntroShown());
            await started;
        }
        catch (e) {
            if (id === this.token && this.movie() && e.name !== 'AbortError')
                this.still();
        }
    }
    onIntroShown() {
        if (!this.movie()) {
            this.intro.classList.remove('on');
            return;
        }
        if (this.o.scene === 'c')
            this.followEdge();
        // 본편이 끝나기 전에 대기 장면을 준비한다
        if (this.posed())
            void this.loadPoses();
        else
            this.prepareLoop();
    }
    prepareLoop() {
        if (this.loop.src)
            return;
        this.loop.src = this.url('idle.mp4');
        this.loop.preload = 'auto';
        this.loop.load();
    }
    rest() {
        this.intro.pause();
        this.resetPointer();
        this.set('rest');
        this.last = this.stamp;
        this.next = this.last + 3100;
        if (this.posed()) {
            this.unload(this.loop);
            if (this.posesReady)
                this.showPose();
            else
                void this.loadPoses();
        }
        else {
            this.canvas.classList.remove('on');
            this.prepareLoop();
            this.loop.currentTime = 0;
            const id = this.token;
            this.loop.play().catch((e) => { if (id === this.token && e.name !== 'AbortError')
                this.still(); });
            this.reveal(this.loop, () => {
                if (this.state !== 'rest')
                    return;
                this.stopEdge();
                this.intro.classList.remove('on');
                this.extend();
            });
        }
        this.sync();
    }
    showPose() {
        this.draw(0);
        this.canvas.classList.add('on');
        this.root.dataset.live = '';
        this.intro.classList.remove('on');
        this.sync();
    }
    act(m) {
        this.last = performance.now();
        this.set(m);
        this.purr = this.stamp + 1250;
    }
    /* ── 멈춤과 재개: 사용자 일시 정지, 탭 전환, 화면 밖 ── */
    blocked() { return this.userPaused || this.offscreen || document.hidden; }
    sync = () => {
        const now = performance.now();
        if (this.blocked()) {
            this.frozenAt ??= now;
            cancelAnimationFrame(this.raf);
            this.raf = 0;
            this.intro.pause();
            this.loop.pause();
            return;
        }
        if (this.frozenAt !== null) {
            const dt = now - this.frozenAt;
            this.frozenAt = null;
            this.stamp += dt;
            this.next += dt;
            this.last += dt;
            this.purr += dt;
        }
        const fail = (e) => { if (e.name !== 'AbortError')
            this.still(); };
        if (this.movie()) {
            if (this.intro.paused && !this.intro.ended && this.intro.readyState > 0)
                this.intro.play().catch(fail);
            return;
        }
        if (this.state === 'still')
            return;
        if (!this.posed()) {
            if (this.loop.paused && this.loop.src)
                this.loop.play().catch(fail);
            return;
        }
        if (!this.raf && this.posesReady)
            this.raf = requestAnimationFrame(this.tick);
    };
    /* ── PC 대기 동작 ── */
    flip(x) { return this.o.scene === 'b' ? W - x : x; }
    patchEye(x, y, ox, oy, r) {
        const pc = this.patch.getContext('2d');
        const sx = this.flip(x);
        pc.clearRect(0, 0, 208, 208);
        pc.drawImage(this.poses[0], sx - 104 - ox, y - 104 - oy, 208, 208, 0, 0, 208, 208);
        const mask = pc.createRadialGradient(104, 104, r * 0.68, 104, 104, r);
        mask.addColorStop(0, '#000');
        mask.addColorStop(1, 'transparent');
        pc.globalCompositeOperation = 'destination-in';
        pc.fillStyle = mask;
        pc.fillRect(0, 0, 208, 208);
        pc.globalCompositeOperation = 'source-over';
        this.ctx.drawImage(this.patch, sx - 104, y - 104);
    }
    draw(i) {
        const k = [this.state, i, this.dx.toFixed(1), this.dy.toFixed(1)].join('/');
        if (k === this.key || !this.poses[i])
            return;
        this.key = k;
        this.ctx.drawImage(this.poses[i], 0, 0, W, H);
        if (this.state === 'wink' && i)
            this.patchEye(1040, 236, 0, 0, 103);
        if (!i && Math.abs(this.dx) + Math.abs(this.dy) > 0.15) {
            this.patchEye(752, 355, this.dx, this.dy, 74);
            this.patchEye(1040, 236, this.dx, this.dy, 72);
        }
    }
    tick = (t) => {
        this.raf = 0;
        if (this.blocked() || this.movie() || this.state === 'still' || !this.posesReady || !this.posed())
            return;
        this.raf = requestAnimationFrame(this.tick);
        let age = t - this.stamp;
        const quiet = t - this.last;
        const calm = this.reduce.matches;
        if (!calm && this.state === 'rest' && !this.drag) {
            if (quiet > QUIET) {
                void this.play(TAP_FRAME[this.o.scene] / FPS);
                return;
            }
            if (t > this.next && quiet > 1200) {
                this.set('idle');
                age = 0;
            }
        }
        if (this.state === 'idle' && this.look && quiet < 100) {
            this.set('rest');
            this.next = t + 3200;
        }
        let i = 0;
        if (this.state === 'idle') {
            let f = age * 0.024;
            while (i < 16 && f >= HOLD[i])
                f -= HOLD[i++];
            if (i === 16) {
                this.set('rest');
                this.next = t + 3100;
                i = 0;
            }
            else
                i++;
        }
        else if (this.state === 'wink' || this.state === 'pet') {
            const remaining = this.state === 'pet' ? this.purr - t : 560 - age;
            if (remaining <= 0) {
                this.rest();
                return;
            }
            i = age < 70 ? 2 : age < 116 ? 3 : remaining < 90 ? 5 : 4;
        }
        const track = this.state === 'rest' && this.look && quiet < 1450 && !calm;
        const x = track ? this.look[0] - 896 : 0;
        const y = track ? this.look[1] - 290 : 0;
        const d = Math.hypot(x, y, 250);
        this.dx += 0.18 * ((12 * x / d) * (this.o.scene === 'b' ? -1 : 1) - this.dx);
        this.dy += 0.18 * (10 * y / d - this.dy);
        this.draw(i);
    };
    point(e) {
        const r = this.frame.getBoundingClientRect(); // 이어 그린 벽을 뺀 실제 영상 영역
        return [this.flip((e.clientX - r.left) * W / r.width), (e.clientY - r.top) * H / r.height];
    }
    onHead = ([x, y]) => ((x - 849) / 245) ** 2 + ((y - 112) / 122) ** 2 < 1;
    onNose = ([x, y]) => Math.hypot(x - 927, y - 354) < 56;
    enabled(e) {
        return e.pointerType === 'mouse' && this.posed() && this.posesReady && !this.blocked() && !this.movie() && this.state !== 'still';
    }
    resetPointer() {
        this.drag = this.look = null;
        this.dist = this.dx = this.dy = 0;
        this.frame.style.cursor = '';
    }
    down = (e) => {
        if (!this.enabled(e) || e.button !== 0)
            return;
        const pt = this.point(e);
        this.last = performance.now();
        if (this.onNose(pt)) {
            this.act('wink');
            return;
        }
        if (this.onHead(pt)) {
            e.preventDefault();
            this.frame.setPointerCapture(e.pointerId);
            this.drag = pt;
            this.dist = 0;
            this.frame.style.cursor = 'grabbing';
        }
    };
    move = (e) => {
        if (!this.enabled(e))
            return;
        const pt = this.point(e);
        this.last = performance.now();
        this.look = pt;
        this.frame.style.cursor = this.drag ? 'grabbing' : this.onNose(pt) ? 'pointer' : this.onHead(pt) ? 'grab' : '';
        if (!this.drag)
            return;
        if (this.onHead(pt) && this.onHead(this.drag))
            this.dist += Math.min(90, Math.hypot(pt[0] - this.drag[0], pt[1] - this.drag[1]));
        else
            this.dist = 0;
        this.drag = pt;
        if (this.dist > 60) {
            if (this.state !== 'pet')
                this.act('pet');
            else
                this.purr = this.last + 900;
            this.dist = 0;
        }
    };
    up = () => { this.drag = null; this.dist = 0; this.frame.style.cursor = ''; };
    /* ── 벽 이어 그리기 ── */
    extend(src) {
        const gap = this.root.clientWidth - this.frame.offsetWidth;
        const h = this.root.clientHeight;
        if (gap < 2 || !h) {
            this.ext.width = 0;
            return;
        }
        const from = src ?? [this.intro, this.loop].find((v) => v.classList.contains('on') && v.readyState > 1) ?? this.poster;
        if (from === this.poster && !this.poster.naturalWidth)
            return;
        const right = this.o.scene === 'b';
        const w = gap + 2;
        if (this.ext.width !== w || this.ext.height !== h) {
            this.ext.width = w;
            this.ext.height = h;
        }
        // 가장자리 3px을 세로로만 부드럽게 줄여 결이 줄무늬로 늘어나지 않게 한다
        const e = this.edge.getContext('2d');
        e.drawImage(from, right ? W - 3 : 0, 0, 3, H, 0, 0, 1, 180);
        const g = this.ext.getContext('2d');
        const s = SLOPE[this.o.scene];
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.drawImage(this.edge, 0, 0, 1, 1, 0, 0, w, h);
        if (right)
            g.setTransform(1, s, 0, 1, 0, 0);
        else
            g.setTransform(1, -s, 0, 1, 0, s * w);
        g.drawImage(this.edge, 0, 0, w, h);
    }
    /** C는 본편 중 카메라가 움직이므로 옆 벽도 프레임마다 따라간다 */
    followEdge() {
        if (!('requestVideoFrameCallback' in this.intro))
            return;
        const step = () => { this.extend(this.intro); this.vfc = this.intro.requestVideoFrameCallback(step); };
        this.stopEdge();
        step();
    }
    stopEdge() {
        if (this.vfc)
            this.intro.cancelVideoFrameCallback(this.vfc);
        this.vfc = 0;
    }
}
