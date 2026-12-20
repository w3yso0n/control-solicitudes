"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Miniatura que no satura la red. Las miniaturas de la Bandeja son la foto
 * original (varios MB cada una): con `loading="lazy"` el navegador igual pide
 * de golpe todas las que caen en su margen amplio, y las del final esperan
 * detrás de descargas pesadas. Aquí:
 * - solo se pide cuando la miniatura está cerca de la vista (200px),
 * - como máximo MAX_SIMULTANEAS descargas a la vez (las visibles primero),
 * - aparece con fade 120ms al terminar (design.md: motion).
 * Al abrir la vista previa, la misma URL ya está en caché.
 */

const MAX_SIMULTANEAS = 4;
let activas = 0;
const espera: (() => void)[] = [];

function pedirTurno(): Promise<() => void> {
  return new Promise((resolve) => {
    const tomar = () => {
      activas++;
      let liberado = false;
      resolve(() => {
        if (liberado) return;
        liberado = true;
        activas--;
        espera.shift()?.();
      });
    };
    if (activas < MAX_SIMULTANEAS) tomar();
    else espera.push(tomar);
  });
}

export function MiniaturaImagen({
  src,
  className = "",
}: {
  src: string;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const liberar = useRef<(() => void) | null>(null);
  const [srcActivo, setSrcActivo] = useState<string | null>(null);
  const [cargada, setCargada] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let cancelado = false;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        void pedirTurno().then((soltar) => {
          if (cancelado) {
            soltar();
            return;
          }
          liberar.current = soltar;
          setSrcActivo(src);
        });
      },
      { rootMargin: "200px" },
    );
    observer.observe(el);
    return () => {
      cancelado = true;
      observer.disconnect();
      liberar.current?.();
      liberar.current = null;
    };
  }, [src]);

  const terminar = () => {
    setCargada(true);
    liberar.current?.();
    liberar.current = null;
  };

  return (
    <span ref={ref} className={`block h-full w-full bg-zinc-100 ${className}`}>
      {srcActivo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={srcActivo}
          alt=""
          decoding="async"
          onLoad={terminar}
          onError={terminar}
          className={`h-full w-full object-cover transition-opacity duration-150 ease-out ${
            cargada ? "opacity-100" : "opacity-0"
          }`}
        />
      ) : null}
    </span>
  );
}
