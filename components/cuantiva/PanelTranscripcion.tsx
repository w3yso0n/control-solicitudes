"use client";

import { Button } from "@/components/ui";
import type { EstadoTranscripcion, ResumenTranscripcionDto } from "@/lib/types";
import { ChevronDown, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Control discreto de la transcripción automática (solo administradores; el
 * servidor también lo exige). Vive en el encabezado de Bandeja de captura.
 */

const AUTO_SYNC_MS = 2 * 60 * 1000;

function suma(c: Record<EstadoTranscripcion, number>, estados: EstadoTranscripcion[]) {
  return estados.reduce((acc, e) => acc + (c[e] ?? 0), 0);
}

function haceCuanto(iso: string | null): string {
  if (!iso) return "nunca";
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return "hace un momento";
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  return h < 24 ? `hace ${h} h` : new Date(iso).toLocaleString("es-MX");
}

export function PanelTranscripcion({ onActualizado }: { onActualizado?: () => void }) {
  const [resumen, setResumen] = useState<ResumenTranscripcionDto | null>(null);
  const [abierto, setAbierto] = useState(false);
  const [montado, setMontado] = useState(false);
  const [visible, setVisible] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [trabajando, setTrabajando] = useState(false);
  const [mensaje, setMensaje] = useState("");
  const [error, setError] = useState("");
  const [avisos, setAvisos] = useState<string[]>([]);
  /** Envío en revisión y decisión que se está confirmando. */
  const [resolviendo, setResolviendo] = useState<{
    envioId: string;
    decision: "reenviar" | "manual";
  } | null>(null);
  const contenedor = useRef<HTMLDivElement>(null);
  const onActualizadoRef = useRef(onActualizado);
  useEffect(() => {
    onActualizadoRef.current = onActualizado;
  }, [onActualizado]);

  const accion = useCallback(
    async (
      nombre: "generar" | "sincronizar" | "reintentar" | "resolver",
      forzar = true,
      extra: Record<string, string> = {},
    ) => {
      setTrabajando(true);
      if (forzar) {
        setError("");
        setMensaje("");
      }
      try {
        const res = await fetch("/api/cuantiva/transcripciones", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ accion: nombre, confirmar: forzar, ...extra }),
        });
        const data = (await res.json()) as {
          resumen?: ResumenTranscripcionDto;
          mensaje?: string | null;
          error?: string | null;
          avisos?: string[];
        };
        if (data.resumen) setResumen(data.resumen);
        if (Array.isArray(data.avisos)) setAvisos(data.avisos);
        if (!res.ok || data.error) {
          setError(data.error || "No se pudo completar la acción");
        } else if (data.mensaje) {
          setMensaje(data.mensaje);
        }
        onActualizadoRef.current?.();
      } catch {
        if (forzar) setError("No se pudo completar la acción");
      } finally {
        setTrabajando(false);
        setConfirmando(false);
        setResolviendo(null);
      }
    },
    [],
  );

  useEffect(() => {
    let vivo = true;
    fetch("/api/cuantiva/transcripciones", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<ResumenTranscripcionDto>) : null))
      .then((d) => {
        if (vivo && d) setResumen(d);
      })
      .catch(() => undefined); // silencioso: el control es secundario
    return () => {
      vivo = false;
    };
  }, []);

  const c = resumen?.conteos;
  const enProceso = c ? suma(c, ["clasificando", "transcribiendo"]) : 0;
  const enCola = c ? suma(c, ["en_cola", "por_transcribir"]) : 0;
  const hayActividad = Boolean(resumen && (resumen.enviosActivos > 0 || enCola > 0));

  // Mientras haya lotes en Anthropic, revisa el avance cada 2 min con la
  // pestaña visible. El servidor limita la frecuencia real.
  useEffect(() => {
    if (!hayActividad || !resumen?.configurada) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void accion("sincronizar", false);
    }, AUTO_SYNC_MS);
    return () => window.clearInterval(id);
  }, [hayActividad, resumen?.configurada, accion]);

  // Panel: aparece 120ms, desaparece 450ms ease-out (design.md).
  const abrir = () => {
    setMontado(true);
    setAbierto(true);
  };
  const cerrar = useCallback(() => {
    setVisible(false);
    setAbierto(false);
  }, []);
  useEffect(() => {
    if (abierto) {
      const id = requestAnimationFrame(() => setVisible(true));
      return () => cancelAnimationFrame(id);
    }
    const t = window.setTimeout(() => setMontado(false), 450);
    return () => window.clearTimeout(t);
  }, [abierto]);

  useEffect(() => {
    if (!abierto) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") cerrar();
    };
    const onClick = (e: MouseEvent) => {
      if (!contenedor.current?.contains(e.target as Node)) cerrar();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onClick);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onClick);
    };
  }, [abierto, cerrar]);

  if (!resumen || !c) return null;

  const total = suma(c, [
    "en_cola",
    "clasificando",
    "por_transcribir",
    "transcribiendo",
    "lista",
    "manual",
    "error",
    "omitida",
  ]);
  const terminados = suma(c, ["lista", "manual", "error", "omitida"]);
  const pct = total > 0 ? Math.round((terminados / total) * 100) : 0;
  const activo = enProceso > 0 || resumen.enviosActivos > 0;

  const etiqueta = activo
    ? `Transcribiendo · ${pct}%`
    : total > 0
      ? `Transcripción · ${c.lista} listas`
      : "Transcripción";

  return (
    <div ref={contenedor} className="relative">
      <button
        type="button"
        onClick={() => (abierto ? cerrar() : abrir())}
        aria-expanded={abierto}
        className="inline-flex items-center gap-2 rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-50"
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            !resumen.configurada
              ? "bg-zinc-300"
              : activo
                ? "animate-pulse bg-magenta"
                : c.error > 0
                  ? "bg-guinda"
                  : "bg-emerald-500"
          }`}
        />
        {etiqueta}
        <ChevronDown
          size={14}
          className={`transition-transform duration-150 ${abierto ? "rotate-180" : ""}`}
        />
      </button>

      {montado ? (
        <div
          className={`absolute right-0 z-30 mt-2 w-[min(23rem,calc(100vw-2rem))] rounded-2xl border border-zinc-200 bg-white p-4 shadow-[0_16px_32px_-16px_rgba(28,10,18,0.35)] transition-opacity ${
            visible
              ? "opacity-100 duration-150 ease-out"
              : "pointer-events-none opacity-0 duration-500 ease-out"
          }`}
        >
          <p className="text-sm font-semibold text-zinc-900">Transcripción automática</p>
          <p className="mt-0.5 text-xs text-zinc-500">
            Haiku clasifica al momento; Sonnet lee impresos y Opus
            manuscritos por lotes (de minutos a 24 h). El texto se revisa en
            la captura; nada se guarda solo.
          </p>

          {!resumen.configurada ? (
            <p className="mt-3 rounded-xl border border-ambar/40 bg-ambar/10 px-3 py-2 text-xs text-[#a05a10]">
              Falta configurar ANTHROPIC_API_KEY en el servidor.
            </p>
          ) : null}

          {total > 0 ? (
            <div className="mt-3">
              <div className="flex items-baseline justify-between text-xs text-zinc-500">
                <span>
                  {terminados} de {total} terminados
                </span>
                <span className="font-medium text-zinc-700">{pct}%</span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-zinc-100">
                <div
                  className="h-full rounded-full bg-guinda transition-[width] duration-500 ease-out"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
                {[
                  ["En cola", enCola, "text-zinc-700"],
                  ["Leyendo", enProceso, "text-magenta"],
                  ["Listas", c.lista, "text-emerald-700"],
                  ["A mano", c.manual, "text-[#a05a10]"],
                  ["Con error", c.error, "text-guinda"],
                  ["Omitidas", c.omitida, "text-zinc-500"],
                ].map(([label, n, color]) => (
                  <div key={label as string} className="rounded-xl bg-zinc-50 px-2.5 py-2">
                    <dt className="text-[10px] uppercase tracking-wide text-zinc-400">
                      {label}
                    </dt>
                    <dd className={`text-sm font-semibold ${color}`}>{n}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : null}

          <p className="mt-3 text-xs text-zinc-500">
            {resumen.porGenerar > 0
              ? `${resumen.porGenerar} pendientes aún sin transcribir.`
              : "No hay pendientes nuevos por transcribir."}{" "}
            {resumen.capturadasExcluidas > 0
              ? `${resumen.capturadasExcluidas} ya capturadas quedan fuera.`
              : ""}
          </p>

          {confirmando ? (
            <div className="mt-3 rounded-xl border border-guinda/20 bg-guinda/[0.03] p-3">
              <p className="text-xs text-zinc-700">
                Se enviarán {resumen.porGenerar} documentos a Claude en modo por
                lotes. Las capturas existentes no se tocan y ningún documento se
                envía dos veces.
              </p>
              <div className="mt-2 flex gap-2">
                <Button
                  type="button"
                  className="px-3 py-1.5 text-xs"
                  disabled={trabajando}
                  onClick={() => void accion("generar")}
                >
                  {trabajando ? "Enviando…" : "Confirmar"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="px-3 py-1.5 text-xs"
                  disabled={trabajando}
                  onClick={() => setConfirmando(false)}
                >
                  Cancelar
                </Button>
              </div>
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                type="button"
                className="px-3 py-1.5 text-xs"
                disabled={!resumen.configurada || resumen.porGenerar === 0 || trabajando}
                onClick={() => setConfirmando(true)}
                title="Encola todos los pendientes de la Bandeja y los envía por lotes"
              >
                Iniciar generación completa
              </Button>
              <Button
                type="button"
                variant="secondary"
                className="px-3 py-1.5 text-xs"
                disabled={!resumen.configurada || trabajando}
                onClick={() => void accion("sincronizar")}
                title="Recoge resultados terminados y envía lo que esté en cola"
              >
                <RefreshCw size={12} className={trabajando ? "animate-spin" : ""} />
                Actualizar avance
              </Button>
              {c.error > 0 ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="px-3 py-1.5 text-xs"
                  disabled={!resumen.configurada || trabajando}
                  onClick={() => void accion("reintentar")}
                >
                  Reintentar errores ({c.error})
                </Button>
              ) : null}
            </div>
          )}

          {mensaje ? <p className="mt-2 text-xs text-emerald-700">{mensaje}</p> : null}
          {avisos.length > 0 ? (
            <ul className="mt-2 space-y-0.5 text-xs text-[#a05a10]">
              {avisos.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          ) : null}
          {error ? (
            <p className="mt-2 text-xs text-guinda" role="alert">
              {error}
            </p>
          ) : null}

          {resumen.porResolver.length > 0 ? (
            <div className="mt-3 rounded-xl border border-ambar/40 bg-ambar/10 p-3">
              <p className="text-[10px] font-medium uppercase tracking-wide text-[#a05a10]">
                Lotes por resolver
              </p>
              <p className="mt-0.5 text-[11px] text-[#a05a10]">
                No se pudo confirmar si Anthropic procesó estos lotes. No se
                reenvían solos para no pagar dos veces.
              </p>
              <ul className="mt-2 space-y-2">
                {resumen.porResolver.map((e) => (
                  <li key={e.id} className="rounded-lg bg-white px-2.5 py-2 text-xs">
                    <p className="font-medium text-zinc-700">
                      {e.documentos} documentos · {e.modelo}
                      {e.batchId ? ` · ${e.batchId}` : ""}
                    </p>
                    <p className="mt-0.5 text-zinc-500">{e.motivo}</p>
                    {resolviendo?.envioId === e.id ? (
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <span className="text-zinc-600">
                          {resolviendo.decision === "reenviar"
                            ? "Reenviar puede duplicar el costo. ¿Confirmas?"
                            : "Pasarán a captura manual. ¿Confirmas?"}
                        </span>
                        <Button
                          type="button"
                          className="px-2.5 py-1 text-xs"
                          disabled={trabajando}
                          onClick={() =>
                            void accion("resolver", true, {
                              envioId: e.id,
                              decision: resolviendo.decision,
                            })
                          }
                        >
                          Confirmar
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          className="px-2.5 py-1 text-xs"
                          disabled={trabajando}
                          onClick={() => setResolviendo(null)}
                        >
                          Cancelar
                        </Button>
                      </div>
                    ) : (
                      <div className="mt-1.5 flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="secondary"
                          className="px-2.5 py-1 text-xs"
                          disabled={trabajando}
                          onClick={() => setResolviendo({ envioId: e.id, decision: "manual" })}
                        >
                          Pasar a captura manual
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          className="px-2.5 py-1 text-xs"
                          disabled={trabajando}
                          onClick={() => setResolviendo({ envioId: e.id, decision: "reenviar" })}
                        >
                          Reenviar
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {resumen.problemas.length > 0 ? (
            <div className="mt-3 border-t border-zinc-100 pt-3">
              <p className="text-[10px] font-medium uppercase tracking-wide text-zinc-400">
                Para captura manual o con error
              </p>
              <ul className="mt-1.5 max-h-40 space-y-1.5 overflow-y-auto">
                {resumen.problemas.map((p) => (
                  <li key={p.documentoId} className="text-xs">
                    <Link
                      href={`/bandeja/${p.loteId}/${p.documentoId}`}
                      className="font-medium text-zinc-700 transition-colors hover:text-guinda"
                    >
                      {p.nombreArchivo}
                    </Link>
                    <span className={p.estado === "error" ? " text-guinda" : " text-zinc-500"}>
                      {" "}
                      · {p.motivo}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <p className="mt-3 text-[11px] text-zinc-400">
            Última revisión: {haceCuanto(resumen.ultimaSincronizacion)}
            {resumen.automatica ? " · automática activa" : " · automática apagada"}
          </p>
        </div>
      ) : null}
    </div>
  );
}
