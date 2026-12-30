/*
 * 자동으로 만든 파일이므로 직접 고치지 않는다.
 * 원본: 포트폴리오 저장소 wol20670/wol20670.github.io 의 src/room/scene.ts
 * 다시 만들기: 포트폴리오 저장소에서 npm run room:sync
 * sha256: 4a3d30e0869af101898b403320b27dc0dab94fe5cdd5ff68c19d98d71ef317be
 */
/*
 * Room 장면 플레이어.
 *
 * 이 파일이 두 저장소의 단일 원본이다. 블로그의 assets/js/room-scene.js 는 여기서 만들어지므로
 * 고친 뒤 npm run room:sync 로 맞춘다. 블로그에서 그대로 쓰도록 다른 파일을 import 하지 않는다.
 *
 * 흐름: 정지 그림 → 본편 1회 → 대기 반복.
 *   · 홈(A·B) PC  : 대기는 WebP 17장. 시선 이동, 코 클릭 윙크, 이마 드래그, 18초 앞발 동작
 *   · 홈 모바일·상세(C): 대기는 반복 영상. 포인터 동작 없음
 * 영상은 늘 16:9 전체를 자르거나 늘리지 않고 보여 준다. 남는 옆 공간은 CSS가 벽 색과 명암으로 잇는다.
 * 새 그림이 실제로 준비된 뒤에만 위에 올리므로 전환 중에 빈 화면이 보이지 않는다.
 * 파일을 불러오지 못하면 포즈 → 반복 영상 → 정지 그림, 본편 → 대기 순서로 물러난다.
 */
const W = 1280;
const H = 720;
const FPS = 24;
const POSES = 17;
/** 대기 한 바퀴에서 1~16번 포즈를 유지하는 프레임 수 */
const HOLD = [8, 2, 1, 3, 2, 5, 3, 3, 4, 4, 6, 8, 5, 4, 4, 7];
/** 본편에서 앞발 동작이 시작되는 프레임 */
const TAP_FRAME = { a: 138, b: 124 };
/**
 * C 영상은 카메라가 원화 밖으로 나가면서 왼쪽에 원화를 뒤집어 늘린 벽이 들어 있다(원본 렌더링의 plate).
 * 카메라 위치로 그 폭을 구해 CSS 가 같은 만큼 벽 색으로 녹인다. 값은 원본 render.cjs 의 camera() 와 같다.
 */
const padOf = (time) => {
    const p = Math.min(1, Math.max(0, (time * 50 - 40) / 111));
    const t = p * p * (3 - 2 * p);
    return (63 * t) / (312 - 54 * t);
};
const QUIET = 18000;
/** 포즈를 불러오는 시도마다 앞에 두는 시간(ms). 실패한 장만 다시 받고, 다 쓰면 반복 영상으로 대기한다 */
const TRIES = [0, 500, 1500];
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
    shade = el('div', 'scene-shade');
    poster = el('img', 'scene-poster');
    intro = el('video', 'scene-video');
    loop = el('video', 'scene-video');
    canvas = el('canvas', 'scene-canvas');
    ctx;
    patch = document.createElement('canvas');
    reduce = matchMedia(REDUCE);
    /** 17장을 모두 받은 뒤에만 채운다 */
    poses = [];
    pose = 'none';
    state = 'still';
    userPaused = false;
    offscreen = false;
    frozenAt = null;
    token = 0;
    /** 반복 영상을 불러온 때의 token. 이전 테마 영상의 늦은 오류를 가려낸다 */
    loopToken = 0;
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
    constructor(root, o) {
        this.root = root;
        this.o = { ...o };
        this.ctx = this.canvas.getContext('2d');
        this.canvas.width = W;
        this.canvas.height = H;
        this.patch.width = this.patch.height = 208;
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
        root.append(this.frame, this.shade);
        const on = { signal: this.ac.signal };
        this.intro.addEventListener('ended', () => this.settle(), on);
        this.intro.addEventListener('error', () => { if (this.movie())
            this.settle(); }, on);
        this.loop.addEventListener('error', this.loopFailed, on);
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
            if (this.pose === 'failed')
                this.pose = 'none'; // 직접 다시 재생하면 포즈도 한 번 더 시도한다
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
        cancelAnimationFrame(this.raf);
        this.stopPad();
        for (const v of [this.intro, this.loop])
            this.unload(v);
        this.poses = [];
        this.shade.remove();
        this.frame.remove();
    }
    /* ── 불러오기 ── */
    url(kind) { return `${this.o.base}${this.o.scene}-${this.o.theme}-${kind}`; }
    idlePoster() { return this.url(this.o.scene === 'c' ? 'idle.webp' : '0.webp'); }
    canAutoplay() {
        const c = navigator.connection;
        return !this.reduce.matches && !c?.saveData;
    }
    /** PC 홈에서만 그림 17장으로 대기한다. 그림을 받지 못했으면 모바일처럼 반복 영상을 쓴다 */
    posed() { return this.pose !== 'failed' && this.o.scene !== 'c' && matchMedia(DESKTOP).matches && matchMedia(FINE).matches; }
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
        const ok = await img.decode().then(() => true, () => false);
        if (id !== this.token)
            return;
        // 받지 못했으면 보이던 그림을 그대로 두고, 처음이라 보이던 그림이 없으면 한 번 더 받아 본다
        if (ok || !this.poster.naturalWidth) {
            this.poster.src = img.src;
            await this.poster.decode().catch(() => { });
            if (id !== this.token)
                return;
        }
        // 새 그림이 준비됐으니 이전 테마의 영상과 포즈를 걷어 낸다
        this.canvas.classList.remove('on');
        this.stopPad();
        this.unload(this.intro);
        this.unload(this.loop);
        this.poses = [];
        this.pose = 'none';
        this.root.dataset.ready = '';
        this.pad(intro ? 0 : Infinity);
        if (intro)
            await this.play(0);
        else if (this.canAutoplay())
            this.rest();
        else
            this.still();
    }
    /** 이전 테마의 요청이 늦게 끝나도 token 이 달라 지금 상태를 건드리지 않는다 */
    async loadPoses() {
        if (this.pose !== 'none')
            return;
        const id = this.token;
        this.pose = 'loading';
        const list = [];
        let left = Array.from({ length: POSES }, (_, i) => i);
        for (const wait of TRIES) {
            if (wait)
                await new Promise((ok) => setTimeout(ok, wait));
            if (id !== this.token)
                return;
            const failed = await Promise.all(left.map(async (i) => {
                const m = new Image();
                m.src = this.url(`${i}.webp`);
                try {
                    await m.decode();
                    list[i] = m;
                    return false;
                }
                catch {
                    return true;
                }
            }));
            if (id !== this.token)
                return;
            left = left.filter((_, k) => failed[k]);
            // 다 받았거나, 보여 줄 그림이 하나도 없으면 기다리지 않는다
            if (!left.length || !this.visible())
                break;
        }
        if (left.length) {
            this.pose = 'failed';
            if (this.state === 'rest')
                this.rest();
            else if (this.movie())
                this.prepareLoop();
            return;
        }
        this.poses = list;
        this.pose = 'ready';
        if (this.state === 'rest' && this.posed())
            this.showPose();
    }
    /** 화면에 그림이나 영상이 하나라도 보이는지 */
    visible() { return this.poster.naturalWidth > 0 || this.frame.querySelector('.on') !== null; }
    /**
     * 반복 영상을 받지 못했거나 재생 도중 깨지면 정지 그림으로 둔다. 스스로 다시 받지 않고, 직접 재생하면 처음부터 받는다.
     * 본편 뒤에 쓰려고 미리 받다가 깨진 것은 넘어간다. 그 영상을 쓸 차례에 prepareLoop 이 한 번 더 받는다.
     */
    loopFailed = () => {
        if (this.loopToken !== this.token || !this.loop.error)
            return;
        if (this.state === 'rest' && !this.posed())
            this.still();
    };
    /** 재생이 막히면(자동재생 차단 등) 정지 그림으로 둔다. 파일이 깨진 경우는 영상마다 error 이벤트가 처리한다 */
    start(v) {
        const id = this.token;
        v.play().catch((e) => {
            if (id !== this.token || e.name === 'AbortError' || v.error)
                return;
            if (v === this.intro && !this.movie())
                return;
            this.still();
        });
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
        this.stopPad();
        this.resetPointer();
        this.set('still');
        // 대기 그림이 준비된 뒤에 영상을 내려야 처음 장면이 잠깐 비치지 않는다
        const img = new Image();
        img.src = this.idlePoster();
        const swap = (ok) => {
            if (id !== this.token || this.state !== 'still')
                return;
            if (ok)
                this.poster.src = img.src;
            // 그림을 받지 못했으면 멈춘 영상을 그대로 둔다. 영상이 깨졌고 이전 그림이 있으면 그림이 낫다
            else if (this.frame.querySelector('.on') && !(this.loop.error && this.poster.naturalWidth))
                return;
            this.canvas.classList.remove('on');
            this.intro.classList.remove('on');
            this.loop.classList.remove('on');
            delete this.root.dataset.live;
            this.pad(Infinity);
        };
        img.decode().then(() => swap(true), () => swap(false));
        this.sync();
    }
    /** 본편(at = 0) 또는 본편 속 앞발 구간을 재생한다 */
    async play(at) {
        const id = this.token;
        const tap = at > 0;
        this.resetPointer();
        this.set(tap ? 'tap' : 'intro');
        if (!this.intro.src || this.intro.error) {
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
        this.start(this.intro);
        this.reveal(this.intro, () => this.onIntroShown());
    }
    onIntroShown() {
        if (!this.movie()) {
            this.intro.classList.remove('on');
            return;
        }
        if (this.o.scene === 'c')
            this.followPad();
        // 본편이 끝나기 전에 대기 장면을 준비한다
        if (this.posed())
            void this.loadPoses();
        else
            this.prepareLoop();
    }
    prepareLoop() {
        if (this.loop.src && !this.loop.error)
            return;
        this.loopToken = this.token;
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
            if (this.pose === 'ready')
                this.showPose();
            else
                void this.loadPoses();
        }
        else {
            this.canvas.classList.remove('on');
            this.prepareLoop();
            this.loop.currentTime = 0;
            this.start(this.loop);
            this.reveal(this.loop, () => {
                if (this.state !== 'rest')
                    return;
                this.stopPad();
                this.intro.classList.remove('on');
                this.pad(Infinity);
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
        if (this.movie()) {
            if (this.intro.paused && !this.intro.ended && this.intro.readyState > 0)
                this.start(this.intro);
            return;
        }
        if (this.state === 'still')
            return;
        if (!this.posed()) {
            if (this.loop.paused && this.loop.src)
                this.start(this.loop);
            return;
        }
        if (!this.raf && this.pose === 'ready')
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
        if (this.blocked() || this.movie() || this.state === 'still' || this.pose !== 'ready' || !this.posed())
            return;
        this.raf = requestAnimationFrame(this.tick);
        let age = t - this.stamp;
        const quiet = t - this.last;
        const calm = this.reduce.matches;
        if (!calm && this.state === 'rest' && !this.drag) {
            if (quiet > QUIET && !this.intro.error) {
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
        return e.pointerType === 'mouse' && this.posed() && this.pose === 'ready' && !this.blocked() && !this.movie() && this.state !== 'still';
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
    /* ── C 영상의 왼쪽 여백 ── */
    pad(time) {
        if (this.o.scene === 'c')
            this.root.style.setProperty('--bleed', padOf(time).toFixed(4));
    }
    /** 본편 중 카메라가 움직이는 동안 실제로 보이는 프레임에 맞춰 여백 폭을 따라간다 */
    followPad() {
        this.stopPad();
        if (!('requestVideoFrameCallback' in this.intro)) {
            this.pad(Infinity);
            return;
        }
        const step = (_, m) => {
            this.pad(m?.mediaTime ?? this.intro.currentTime);
            this.vfc = this.intro.requestVideoFrameCallback(step);
        };
        step(0);
    }
    stopPad() {
        if (this.vfc)
            this.intro.cancelVideoFrameCallback(this.vfc);
        this.vfc = 0;
    }
}
