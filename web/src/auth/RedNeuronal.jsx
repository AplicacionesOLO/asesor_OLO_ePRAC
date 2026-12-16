// ═══════════════════════════════════════════════════════════════════════════
// AUTH · Fondo animado de red neuronal (canvas) para la pantalla de inicio.
// Neuronas que flotan, sinapsis entre las cercanas y señales que viajan de una
// a otra encadenándose, como un razonamiento. Reacciona al puntero y respeta
// «reducir movimiento» del sistema (dibuja un cuadro fijo).
// ═══════════════════════════════════════════════════════════════════════════
import { useEffect, useRef } from "react";

const DIST = 150;                                   // distancia máxima de una sinapsis (px)
const COLORES = ["167,139,250", "45,212,191", "129,140,248"];   // violeta · turquesa · índigo

export function RedNeuronal({ className }) {
  const ref = useRef(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas.getContext("2d");
    const reducir = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let w = 0, h = 0, nodos = [], pulsos = [], raf = 0;
    const puntero = { x: -1e4, y: -1e4 };

    const crear = () => {
      const n = Math.round(Math.min(120, Math.max(36, (w * h) / 10500)));
      nodos = Array.from({ length: n }, () => ({
        x: Math.random() * w, y: Math.random() * h,
        vx: (Math.random() - 0.5) * 0.28, vy: (Math.random() - 0.5) * 0.28,
        r: Math.random() < 0.12 ? 2.8 : 1.3 + Math.random() * 0.9,
        fase: Math.random() * Math.PI * 2,
        brillo: 0,
      }));
      pulsos = [];
    };

    const medir = () => {
      const r = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = r.width; h = r.height;
      canvas.width = Math.max(1, w * dpr); canvas.height = Math.max(1, h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      crear();
      if (reducir) cuadro(0);
    };

    const vecino = (a) => {
      const cerca = nodos.filter(b => b !== a && (a.x - b.x) ** 2 + (a.y - b.y) ** 2 < DIST * DIST);
      return cerca.length ? cerca[(Math.random() * cerca.length) | 0] : null;
    };
    const disparar = (a, color) => {
      const b = a && vecino(a);
      if (b) pulsos.push({ a, b, p: 0, v: 0.012 + Math.random() * 0.014, color: color ?? COLORES[(Math.random() * COLORES.length) | 0], saltos: 0 });
    };

    function cuadro(t) {
      ctx.clearRect(0, 0, w, h);

      // movimiento (con vuelta por los bordes)
      if (!reducir) for (const n of nodos) {
        n.x += n.vx; n.y += n.vy;
        if (n.x < -20) n.x = w + 20; else if (n.x > w + 20) n.x = -20;
        if (n.y < -20) n.y = h + 20; else if (n.y > h + 20) n.y = -20;
      }

      // sinapsis
      ctx.lineWidth = 0.7;
      for (let i = 0; i < nodos.length; i++) {
        const a = nodos[i];
        for (let j = i + 1; j < nodos.length; j++) {
          const b = nodos[j], dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy;
          if (d2 > DIST * DIST) continue;
          const mx = (a.x + b.x) / 2 - puntero.x, my = (a.y + b.y) / 2 - puntero.y;
          const foco = Math.max(0, 1 - Math.sqrt(mx * mx + my * my) / 220);
          const alfa = (1 - Math.sqrt(d2) / DIST) * (0.22 + foco * 0.45);
          ctx.strokeStyle = `rgba(167,139,250,${alfa})`;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        }
      }

      // señales: viajan por una sinapsis y a veces siguen a la siguiente neurona
      if (!reducir) {
        if (pulsos.length < 28 && Math.random() < 0.09) disparar(nodos[(Math.random() * nodos.length) | 0]);
        for (let k = pulsos.length - 1; k >= 0; k--) {
          const s = pulsos[k];
          s.p += s.v;
          if (s.p >= 1) {
            s.b.brillo = 1;
            pulsos.splice(k, 1);
            if (s.saltos < 5 && Math.random() < 0.72) {
              disparar(s.b, s.color);
              const nuevo = pulsos[pulsos.length - 1];
              if (nuevo && nuevo.a === s.b) nuevo.saltos = s.saltos + 1;
            }
            continue;
          }
          const x = s.a.x + (s.b.x - s.a.x) * s.p, y = s.a.y + (s.b.y - s.a.y) * s.p;
          const g = ctx.createRadialGradient(x, y, 0, x, y, 9);
          g.addColorStop(0, `rgba(${s.color},0.95)`); g.addColorStop(1, `rgba(${s.color},0)`);
          ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = `rgba(${s.color},0.55)`; ctx.lineWidth = 1.3;
          const cola = Math.max(0, s.p - 0.18);
          ctx.beginPath();
          ctx.moveTo(s.a.x + (s.b.x - s.a.x) * cola, s.a.y + (s.b.y - s.a.y) * cola);
          ctx.lineTo(x, y); ctx.stroke();
        }
      }

      // neuronas
      for (const n of nodos) {
        const dx = n.x - puntero.x, dy = n.y - puntero.y;
        const foco = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) / 180);
        const latido = reducir ? 0.5 : 0.5 + 0.5 * Math.sin(t / 900 + n.fase);
        const luz = Math.min(1, n.brillo + foco * 0.7);
        if (luz > 0.05 || n.r > 2.5) {
          const radio = n.r * (4 + luz * 5);
          const g = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, radio);
          g.addColorStop(0, `rgba(196,181,253,${0.18 + luz * 0.5})`); g.addColorStop(1, "rgba(196,181,253,0)");
          ctx.fillStyle = g; ctx.beginPath(); ctx.arc(n.x, n.y, radio, 0, Math.PI * 2); ctx.fill();
        }
        ctx.fillStyle = `rgba(226,232,240,${0.55 + latido * 0.3 + luz * 0.15})`;
        ctx.beginPath(); ctx.arc(n.x, n.y, n.r + luz * 1.2, 0, Math.PI * 2); ctx.fill();
        n.brillo *= 0.94;
      }

      if (!reducir) raf = requestAnimationFrame(cuadro);
    }

    const mover = e => { const r = canvas.getBoundingClientRect(); puntero.x = e.clientX - r.left; puntero.y = e.clientY - r.top; };
    const salir = () => { puntero.x = puntero.y = -1e4; };
    const ro = new ResizeObserver(medir);
    ro.observe(canvas);
    window.addEventListener("pointermove", mover);
    document.addEventListener("pointerleave", salir);
    medir();
    if (!reducir) raf = requestAnimationFrame(cuadro);

    return () => {
      cancelAnimationFrame(raf); ro.disconnect();
      window.removeEventListener("pointermove", mover);
      document.removeEventListener("pointerleave", salir);
    };
  }, []);

  return <canvas ref={ref} className={className} aria-hidden="true"/>;
}
