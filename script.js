// Recorrido por scroll: el scroll no reproduce el vídeo, solo decide en qué segundo está.
// Con N clips hay N+1 paradas (p = 0, 1, ... N). El clip i cubre de p = i a p = i + 1.

(() => {
  const world = document.querySelector('.world');
  const header = document.getElementById('top');
  const videos = [...world.querySelectorAll('video')];
  const stops = [...world.querySelectorAll('.stop')];
  const loader = world.querySelector('.loader');
  const hint = world.querySelector('.scroll-hint');
  const dotsList = world.querySelector('.dots');
  const N = videos.length;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const ready = new Array(N).fill(false);
  let target = 0;   // posición a la que nos lleva el scroll
  let current = 0;  // posición suavizada que se pinta
  let lenis = null;

  // Descargamos cada clip entero (blob): así buscar un segundo concreto es instantáneo
  // y no depende de la red. Si falla (p. ej. abriendo el archivo con file://), usamos la URL directa.
  // En móvil algunos eventos no llegan o play() se queda pendiente: ningún paso puede bloquear la carga
  const within = (ms, p) => Promise.race([p, new Promise((ok) => setTimeout(ok, ms))]);
  const status = (txt) => { loader.textContent = `Cargando recorrido… ${txt}`; };

  // Progreso de descarga de cada clip (0 a 1) y porcentaje global que se enseña en la pantalla de carga
  const progress = new Array(N).fill(0);
  const showProgress = () => status(`${Math.round((progress.reduce((a, b) => a + b, 0) / N) * 100)}%`);

  // Descarga un clip entero contando los bytes, para poder enseñar un porcentaje real
  async function fetchBlob(url, i) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(res.status);
    const total = Number(res.headers.get('content-length')) || 0;
    if (!res.body || !total) {
      const blob = await res.blob();
      progress[i] = 1; showProgress();
      return blob;
    }
    const reader = res.body.getReader();
    const parts = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.length;
      progress[i] = got / total; showProgress();
    }
    return new Blob(parts, { type: 'video/mp4' });
  }

  async function load(video, i) {
    try {
      video.src = URL.createObjectURL(await fetchBlob(video.dataset.src, i));
    } catch {
      video.src = video.dataset.src;
    }
    progress[i] = 1;
    await within(6000, new Promise((ok) => {
      if (video.readyState >= 2) return ok();
      ['loadeddata', 'canplay', 'error'].forEach((ev) => video.addEventListener(ev, ok, { once: true }));
    }));
    // Safari en iPhone no pinta fotogramas buscados hasta que el vídeo se ha reproducido una vez
    try { await within(1500, video.play()); video.pause(); } catch {}
    try { video.currentTime = 0; } catch {}
    ready[i] = true;
  }

  // Los clips se descargan a la vez y la pantalla de carga se quita cuando están todos:
  // si no, al hacer scroll rápido se llegaba a un clip aún sin descargar y se veía negro.
  // Salvavidas: si algo va muy lento (45 s), se abre igualmente con lo que haya.
  showProgress();
  const hideLoader = () => loader.classList.add('done');
  setTimeout(hideLoader, 45000);
  Promise.all(videos.map((v, i) => load(v, i).catch(() => { progress[i] = 1; })))
    .then(hideLoader);

  // Ir a una parada del recorrido (puntos laterales y botones con data-go)
  function goTo(i) {
    const y = world.offsetTop + (i / N) * (world.offsetHeight - innerHeight);
    if (lenis) lenis.scrollTo(y, { duration: 1.6 });
    else scrollTo({ top: y, behavior: reduce ? 'auto' : 'smooth' });
  }

  const dots = [];
  for (let i = 0; i <= N; i++) {
    const b = document.createElement('button');
    b.setAttribute('aria-label', `Ir a la parada ${i + 1}`);
    b.addEventListener('click', () => goTo(i));
    const li = document.createElement('li');
    li.append(b);
    dotsList.append(li);
    dots.push(b);
  }

  document.querySelectorAll('[data-go]').forEach((el) => {
    el.addEventListener('click', (e) => { e.preventDefault(); goTo(Number(el.dataset.go)); });
  });

  function readScroll() {
    const total = world.offsetHeight - innerHeight;
    const raw = total > 0 ? Math.min(Math.max(-world.getBoundingClientRect().top / total, 0), 1) : 0;
    target = raw * N;
    // La cabecera pasa a fondo claro cuando ya hemos salido del recorrido
    header.classList.toggle('light', world.getBoundingClientRect().bottom < 90);
  }

  // Pedimos un fotograma nuevo solo cuando el anterior ya se ha pintado: si apilamos peticiones
  // el navegador va a tirones. Redondeamos al fotograma (24 fps) para no pedir lo que ya se ve.
  const FPS = 48;
  const busy = new WeakSet();
  function seek(video, time) {
    const t = Math.round(time * FPS) / FPS;
    if (busy.has(video) || Math.abs(video.currentTime - t) < 0.5 / FPS) return;
    busy.add(video);
    video.addEventListener('seeked', () => busy.delete(video), { once: true });
    video.currentTime = t;
  }

  function render(p) {
    const i = Math.min(Math.floor(p), N - 1);
    const t = p - i;

    // Si el clip de esta parada aún no está listo, se queda en pantalla el último que sí lo está (nunca negro)
    const shown = ready[i] ? i : ready.lastIndexOf(true, i);
    videos.forEach((v, k) => v.classList.toggle('on', k === shown));

    const v = videos[i];
    if (ready[i] && v.duration) {
      // Tope justo antes del final para que el vídeo no se marque como terminado
      seek(v, Math.min(t * v.duration, v.duration - 0.05));
      // Dejamos los clips vecinos colocados para que el cambio entre clips no parpadee
      if (ready[i + 1]) seek(videos[i + 1], 0);
      if (ready[i - 1]) seek(videos[i - 1], videos[i - 1].duration - 0.05);
    }

    // Textos: --o es 1 en su parada y baja a 0 al alejarnos; --s decide hacia dónde se desplazan
    stops.forEach((s) => {
      const at = Number(s.dataset.at);
      const o = Math.min(1, Math.max(0, 1.4 - Math.abs(p - at) * 3));
      s.style.setProperty('--o', o.toFixed(3));
      s.style.setProperty('--s', p < at ? 1 : -1);
      s.classList.toggle('live', o > 0.6);
    });

    hint.style.opacity = Math.max(0, 1 - p * 8);
    dots.forEach((d, k) => d.classList.toggle('on', k === Math.round(p)));
  }

  // El suavizado depende del tiempo y no del número de fotogramas: así va igual a 60 Hz que a 120 Hz (iPhone Pro)
  let last = performance.now();
  function loop(now = performance.now()) {
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    current += (target - current) * (reduce ? 1 : 1 - Math.exp(-dt * 14));
    render(current);
    requestAnimationFrame(loop);
  }

  addEventListener('scroll', readScroll, { passive: true });
  addEventListener('resize', readScroll);
  readScroll();
  loop();

  // Scroll suave (Lenis), si ha cargado
  if (window.Lenis && !reduce) {
    lenis = new Lenis({ lerp: 0.1, anchors: true });
    const raf = (time) => { lenis.raf(time); requestAnimationFrame(raf); };
    requestAnimationFrame(raf);
  }

  // Aparición de las secciones de abajo
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => e.isIntersecting && e.target.classList.add('in'));
  }, { threshold: 0.15 });
  document.querySelectorAll('.reveal').forEach((el) => io.observe(el));
})();
