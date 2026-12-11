"use client";

import { AvisoExito } from "@/components/AvisoExito";
import { EvidenciaMedia } from "@/components/cumplimientos/EvidenciaMedia";
import { DatosCaptura } from "@/components/peticiones/DatosCaptura";
import {
  BadgeEstatus,
  antiguedad,
  diasEntre,
  fechaCorta,
  fechaHora,
  hoyIso,
} from "@/components/resoluciones/estatus";
import { Button, Card, Field, Input, Select, Textarea } from "@/components/ui";
import { useBodyScrollLock } from "@/lib/body-scroll-lock";
import { CATEGORIA_POR_ID, COMPLEJIDADES } from "@/lib/catalogos";
import {
  esGestionable,
  puedeEditarEvidencia,
  puedeMarcarCumplida,
} from "@/lib/cumplimiento";
import {
  ACCEPT_EVIDENCIA,
  esVideoEvidencia,
  limiteEvidenciaBytes,
} from "@/lib/evidencia-media";
import { nombreMunicipio } from "@/lib/lote-titulo";
import type { PlantillasConfig } from "@/lib/plantillas-default";
import type { MovimientoDto } from "@/lib/services/resoluciones";
import type { Complejidad, PeticionConsultaDto } from "@/lib/types";
import { validarCumplida } from "@/lib/validar-cumplida";
import { telefonoVisibleConsulta } from "@/lib/whatsapp-acuse";
import {
  Check,
  ChevronDown,
  ImagePlus,
  Maximize2,
  Play,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

type ArchivoLocal = { id: string; file: File; url: string; video: boolean };

function textoMovimiento(detalle: string) {
  return detalle
    .replace(/\ben_gestion\b/g, "en gestión")
    .replace(/\bno_procede\b/g, "no procede")
    .replace(/\bcompromiso_gobierno\b/g, "compromiso de gobierno");
}

function Etiqueta({ children }: { children: string }) {
  return (
    <p className="text-[11px] uppercase tracking-wide text-zinc-400">{children}</p>
  );
}

/**
 * Panel único de un caso: quién es, cómo va, movimientos y "Marcar como
 * cumplida" con evidencia. Se usa en Resoluciones (sencillo) y en Peticiones
 * (con la pestaña "Datos de captura").
 */
export function PanelCaso({
  peticion: inicial,
  onCerrar,
  onActualizada,
  puedeReclasificar = false,
  soloLectura = false,
  captura,
}: {
  peticion: PeticionConsultaDto;
  onCerrar: () => void;
  onActualizada: (p: PeticionConsultaDto) => void;
  /** Operador y admin: cambiar complejidad (disclosure al fondo). */
  puedeReclasificar?: boolean;
  /** Candidata: ve todo, no cambia nada. */
  soloLectura?: boolean;
  /** Si viene, agrega la pestaña "Datos de captura" (Peticiones). */
  captura?: { puedeBandeja: boolean; plantillas: PlantillasConfig };
}) {
  const [pestana, setPestana] = useState<"avance" | "captura">("avance");
  const [docAmpliado, setDocAmpliado] = useState(false);
  const [peticion, setPeticion] = useState(inicial);
  const [historial, setHistorial] = useState<MovimientoDto[] | null>(null);
  const [fecha, setFecha] = useState(hoyIso);
  const [descripcion, setDescripcion] = useState("");
  const [resueltoPor, setResueltoPor] = useState("");
  const [archivos, setArchivos] = useState<ArchivoLocal[]>([]);
  const [enviando, setEnviando] = useState(false);
  const [progreso, setProgreso] = useState("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<{ url: string; adjunta: boolean } | null>(
    null,
  );
  const [exito, setExito] = useState<string | null>(null);
  const [reclasificarAbierto, setReclasificarAbierto] = useState(false);
  const [complejidad, setComplejidad] = useState<Complejidad>(inicial.complejidad);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileFormRef = useRef<HTMLInputElement>(null);
  const fileAgregarRef = useRef<HTMLInputElement>(null);
  const archivosRef = useRef<ArchivoLocal[]>([]);
  const peticionRef = useRef(inicial);
  const onActualizadaRef = useRef(onActualizada);

  useBodyScrollLock(true);

  useEffect(() => {
    onActualizadaRef.current = onActualizada;
  }, [onActualizada]);

  useEffect(() => {
    archivosRef.current = archivos;
  }, [archivos]);

  // Libera las vistas previas locales al cerrar el panel.
  useEffect(
    () => () => {
      for (const a of archivosRef.current) URL.revokeObjectURL(a.url);
    },
    [],
  );

  /** Actualiza el panel y avisa a la lista. */
  const aplicar = useCallback((p: PeticionConsultaDto) => {
    peticionRef.current = p;
    setPeticion(p);
    onActualizadaRef.current(p);
  }, []);

  const cargarCaso = useCallback(async () => {
    try {
      const res = await fetch(`/api/resoluciones/${inicial.id}`);
      const data = (await res.json()) as
        | { peticion: PeticionConsultaDto; historial: MovimientoDto[] }
        | { error?: string };
      if (!res.ok || !("peticion" in data)) {
        setHistorial([]);
        return;
      }
      aplicar(data.peticion);
      setHistorial(data.historial);
    } catch {
      setHistorial([]);
    }
  }, [inicial.id, aplicar]);

  useEffect(() => {
    void cargarCaso();
  }, [cargarCaso]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || exito || docAmpliado) return;
      if (preview) {
        setPreview(null);
        return;
      }
      if (!enviando) onCerrar();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCerrar, preview, enviando, exito, docAmpliado]);

  function mostrarError(mensaje: string) {
    setError(mensaje);
    scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }

  function aplicarEvidencias(urls: string[]) {
    aplicar({ ...peticionRef.current, evidenciaUrls: urls });
  }

  /** Valida tamaño; devuelve los archivos aceptados. */
  function filtrarArchivos(lista: FileList | null): File[] {
    const files = lista ? [...lista] : [];
    const aceptados: File[] = [];
    for (const file of files) {
      const max = limiteEvidenciaBytes(file);
      if (file.size > max) {
        mostrarError(
          `${file.name} supera el límite de ${Math.round(max / (1024 * 1024))} MB.`,
        );
        continue;
      }
      aceptados.push(file);
    }
    return aceptados;
  }

  /** Sube uno por uno (cada petición HTTP lleva un solo archivo). */
  async function subirArchivos(
    items: { file: File; id?: string }[],
  ): Promise<boolean> {
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]!;
      setProgreso(
        items.length > 1
          ? `Subiendo evidencia ${i + 1} de ${items.length}…`
          : "Subiendo evidencia…",
      );
      try {
        const form = new FormData();
        form.append("file", item.file);
        const res = await fetch(`/api/resoluciones/${peticion.id}/evidencia`, {
          method: "POST",
          body: form,
        });
        const data = (await res.json()) as { urls?: string[]; error?: string };
        if (!res.ok || !data.urls) {
          mostrarError(data.error ?? `No se pudo subir ${item.file.name}`);
          return false;
        }
        aplicarEvidencias(data.urls);
        if (item.id) {
          const id = item.id;
          setArchivos((prev) => {
            const quitado = prev.find((a) => a.id === id);
            if (quitado) URL.revokeObjectURL(quitado.url);
            return prev.filter((a) => a.id !== id);
          });
        }
      } catch {
        mostrarError(`No se pudo subir ${item.file.name}`);
        return false;
      }
    }
    return true;
  }

  async function quitarEvidencia(url: string) {
    setEnviando(true);
    setError("");
    try {
      const res = await fetch(`/api/resoluciones/${peticion.id}/evidencia`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const data = (await res.json()) as { urls?: string[]; error?: string };
      if (!res.ok || !data.urls) {
        mostrarError(data.error ?? "No se pudo eliminar la evidencia");
        return;
      }
      aplicarEvidencias(data.urls);
      if (preview?.url === url) setPreview(null);
      void cargarCaso();
    } catch {
      mostrarError("No se pudo eliminar la evidencia");
    } finally {
      setEnviando(false);
    }
  }

  function agregarAlFormulario(lista: FileList | null) {
    const files = filtrarArchivos(lista);
    if (fileFormRef.current) fileFormRef.current.value = "";
    if (files.length === 0) return;
    setArchivos((prev) => [
      ...prev,
      ...files.map((file) => ({
        id: crypto.randomUUID(),
        file,
        url: URL.createObjectURL(file),
        video: file.type.startsWith("video/") || esVideoEvidencia(file.name),
      })),
    ]);
  }

  function quitarLocal(id: string) {
    setArchivos((prev) => {
      const quitado = prev.find((a) => a.id === id);
      if (quitado) URL.revokeObjectURL(quitado.url);
      return prev.filter((a) => a.id !== id);
    });
  }

  async function agregarEvidenciaDespues(lista: FileList | null) {
    const files = filtrarArchivos(lista);
    if (fileAgregarRef.current) fileAgregarRef.current.value = "";
    if (files.length === 0) return;
    setEnviando(true);
    setError("");
    const ok = await subirArchivos(files.map((file) => ({ file })));
    setEnviando(false);
    setProgreso("");
    void cargarCaso();
    if (ok) {
      setExito(
        files.length === 1
          ? "Evidencia agregada"
          : `${files.length} evidencias agregadas`,
      );
    }
  }

  const validacion = validarCumplida({ fecha, descripcion, resueltoPor }, hoyIso());
  const falta = "error" in validacion ? validacion.error : null;

  async function onMarcarCumplida(e: FormEvent) {
    e.preventDefault();
    if (enviando) return;
    if (falta) {
      mostrarError(falta);
      return;
    }
    setEnviando(true);
    setError("");
    try {
      // Primero la evidencia: si falla, la petición no se cierra a medias.
      if (archivos.length > 0) {
        const ok = await subirArchivos(
          archivos.map((a) => ({ file: a.file, id: a.id })),
        );
        if (!ok) return;
      }
      setProgreso("Guardando…");
      const res = await fetch(`/api/resoluciones/${peticion.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fecha,
          descripcion: descripcion.trim(),
          resueltoPor: resueltoPor.trim(),
        }),
      });
      const data = (await res.json()) as
        | { peticion: PeticionConsultaDto }
        | { error?: string };
      if (!res.ok || !("peticion" in data)) {
        mostrarError(
          "error" in data && data.error
            ? data.error
            : "No se pudo marcar como cumplida",
        );
        return;
      }
      aplicar(data.peticion);
      void cargarCaso();
      setExito("Marcada como cumplida");
    } catch {
      mostrarError("No se pudo marcar como cumplida");
    } finally {
      setEnviando(false);
      setProgreso("");
    }
  }

  async function onReclasificar(e: FormEvent) {
    e.preventDefault();
    if (enviando || complejidad === peticion.complejidad) return;
    setEnviando(true);
    setError("");
    try {
      const res = await fetch(`/api/cumplimientos/${peticion.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accion: "reclasificar", complejidad }),
      });
      const data = (await res.json()) as
        | { peticion: PeticionConsultaDto }
        | { error?: string };
      if (!res.ok || !("peticion" in data)) {
        mostrarError(
          "error" in data && data.error ? data.error : "No se pudo reclasificar",
        );
        return;
      }
      aplicar(data.peticion);
      void cargarCaso();
      setReclasificarAbierto(false);
    } catch {
      mostrarError("No se pudo reclasificar");
    } finally {
      setEnviando(false);
    }
  }

  const gestionable = esGestionable(peticion);
  const pendiente = puedeMarcarCumplida(peticion);
  const editarEvidencia = !soloLectura && puedeEditarEvidencia(peticion);
  const telefono = telefonoVisibleConsulta(peticion);
  const categoria =
    CATEGORIA_POR_ID[peticion.categoriaId]?.nombre ?? peticion.categoriaId;
  const registro = peticion.cerradoPorNombre?.trim() || null;
  const tardo =
    peticion.estatus === "cumplida" && peticion.fechaCumplimiento
      ? diasEntre(peticion.fechaCaptura, peticion.fechaCumplimiento)
      : null;

  const gridEvidencia = (urls: string[]) => (
    <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
      {urls.map((url) => (
        <li
          key={url}
          className="group relative overflow-hidden rounded-xl border border-zinc-200 bg-zinc-50"
        >
          <button
            type="button"
            onClick={() => setPreview({ url, adjunta: true })}
            className="block w-full cursor-zoom-in"
            aria-label="Ver evidencia en grande"
          >
            <EvidenciaMedia url={url} className="h-24 w-full object-cover" />
            <span className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-tinta/55 py-1 text-[11px] font-medium text-white transition-opacity duration-300 ease-out sm:opacity-0 sm:group-hover:opacity-100 sm:group-hover:duration-150 sm:group-focus-within:opacity-100">
              <Maximize2 size={12} /> Ver
            </span>
          </button>
          {editarEvidencia ? (
            <button
              type="button"
              disabled={enviando}
              onClick={() => void quitarEvidencia(url)}
              className="absolute right-1.5 top-1.5 inline-flex h-7 w-7 items-center justify-center rounded-full bg-white/95 text-guinda shadow-sm ring-1 ring-zinc-200 transition-colors hover:bg-guinda hover:text-white disabled:opacity-50"
              aria-label="Eliminar evidencia"
            >
              <Trash2 size={13} />
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="panel-caso-folio"
      >
        <button
          type="button"
          className="absolute inset-0 bg-tinta/45 backdrop-blur-[2px]"
          aria-label="Cerrar"
          onClick={() => {
            if (!enviando) onCerrar();
          }}
        />
        <Card className="relative z-10 flex h-[min(94dvh,900px)] min-h-0 w-full max-w-2xl flex-col overflow-hidden rounded-b-none sm:rounded-[1.75rem]">
          <div className="flex shrink-0 items-start justify-between gap-3 border-b border-zinc-100 px-5 py-4">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-[0.15em] text-guinda">
                Caso
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <p
                  id="panel-caso-folio"
                  className="font-mono text-sm font-semibold text-zinc-900"
                >
                  {peticion.folio}
                </p>
                <BadgeEstatus estatus={peticion.estatus} />
              </div>
            </div>
            <button
              type="button"
              onClick={onCerrar}
              disabled={enviando}
              className="rounded-full p-1.5 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-50"
              aria-label="Cerrar"
            >
              <X size={16} />
            </button>
          </div>

          {captura ? (
            <div
              className="flex shrink-0 gap-1 border-b border-zinc-100 px-5 py-2"
              role="tablist"
              aria-label="Secciones del caso"
            >
              {(
                [
                  ["avance", "Avance"],
                  ["captura", "Datos de captura"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={pestana === id}
                  onClick={() => setPestana(id)}
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors duration-150 ease-out ${
                    pestana === id
                      ? "bg-zinc-900 text-white"
                      : "text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}

          {error ? (
            <p
              className="shrink-0 border-b border-guinda/20 bg-guinda/5 px-5 py-2.5 text-sm text-guinda"
              role="alert"
            >
              {error}
            </p>
          ) : null}

          <div
            ref={scrollRef}
            className="h-0 min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
          >
            {captura && pestana === "captura" ? (
              <DatosCaptura
                peticion={peticion}
                plantillas={captura.plantillas}
                onAmpliadoChange={setDocAmpliado}
              />
            ) : (
              <>
            {/* Quién y qué pidió */}
            <section>
              <p className="text-lg font-semibold tracking-tight text-zinc-900">
                {peticion.ciudadanoNombre}
              </p>
              <p className="mt-0.5 text-sm text-zinc-500">
                {nombreMunicipio(peticion.cveMun)}
                {telefono !== "Sin teléfono" ? ` · ${telefono}` : ""}
              </p>
              <p className="mt-0.5 text-xs text-zinc-400">
                Recibida el {fechaCorta(peticion.fechaCaptura)} · {categoria}
              </p>
              <div className="mt-3 rounded-xl border border-zinc-100 bg-zinc-50 px-3 py-3">
                <Etiqueta>Lo que pidió</Etiqueta>
                <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-zinc-700">
                  {peticion.descripcion.trim() || "Sin descripción."}
                </p>
              </div>
            </section>

            {/* Cómo va */}
            <section>
              <Etiqueta>Cómo va</Etiqueta>
              <p className="mt-1 text-sm font-semibold text-zinc-900">
                {pendiente
                  ? `Pendiente · abierta ${antiguedad(peticion.fechaCaptura)}`
                  : peticion.estatus === "cumplida"
                    ? `Cumplida${
                        peticion.fechaCumplimiento
                          ? ` el ${fechaCorta(peticion.fechaCumplimiento)}`
                          : ""
                      }${
                        tardo !== null
                          ? ` · se resolvió en ${tardo === 1 ? "1 día" : `${tardo} días`}`
                          : ""
                      }`
                    : !gestionable
                      ? "Compromiso de gobierno"
                      : "Cerrada"}
              </p>
              {!gestionable ? (
                <p className="mt-0.5 text-xs leading-5 text-zinc-500">
                  Es estructural: no se resuelve en el pipeline de campaña.
                </p>
              ) : null}
              {peticion.responsableNombre ? (
                <p className="mt-0.5 text-xs text-zinc-500">
                  Asignada a {peticion.responsableNombre}
                </p>
              ) : null}

              <div className="mt-3">
                <p className="text-xs font-medium text-zinc-500">Movimientos</p>
                {historial === null ? (
                  <p className="mt-1 text-xs text-zinc-400">Cargando…</p>
                ) : historial.length === 0 ? (
                  <p className="mt-1 text-xs text-zinc-400">
                    Sin movimientos registrados.
                  </p>
                ) : (
                  <ul className="mt-2 space-y-2 border-l border-zinc-200 pl-3">
                    {historial.map((m) => (
                      <li key={m.id} className="relative">
                        <span className="absolute -left-[15.5px] top-1.5 h-2 w-2 rounded-full bg-zinc-300 ring-2 ring-white" />
                        <p className="text-sm text-zinc-700">
                          {textoMovimiento(m.detalle)}
                        </p>
                        <p className="text-[11px] text-zinc-400">
                          {fechaHora(m.fecha)}
                          {m.actor ? ` · ${m.actor}` : ""}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>

            {/* Ya cumplida: lo que se hizo y su evidencia */}
            {peticion.estatus === "cumplida" ? (
              <section className="space-y-3 rounded-2xl border border-emerald-100 bg-emerald-50/40 p-4">
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                    <Check size={14} />
                  </span>
                  <p className="text-sm font-semibold text-zinc-900">Cumplida</p>
                </div>
                {peticion.descripcionCumplimiento ? (
                  <div>
                    <Etiqueta>Qué se hizo</Etiqueta>
                    <p className="mt-0.5 whitespace-pre-wrap text-sm leading-6 text-zinc-700">
                      {peticion.descripcionCumplimiento}
                    </p>
                  </div>
                ) : null}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Etiqueta>Lo resolvió</Etiqueta>
                    <p className="mt-0.5 text-sm text-zinc-800">
                      {peticion.resueltoPor || "—"}
                    </p>
                  </div>
                  <div>
                    <Etiqueta>Registró</Etiqueta>
                    <p className="mt-0.5 text-sm text-zinc-800">{registro ?? "—"}</p>
                  </div>
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <Etiqueta>{`Evidencia (${peticion.evidenciaUrls.length})`}</Etiqueta>
                    {editarEvidencia ? (
                      <>
                        <input
                          ref={fileAgregarRef}
                          type="file"
                          multiple
                          accept={ACCEPT_EVIDENCIA}
                          className="hidden"
                          onChange={(e) => void agregarEvidenciaDespues(e.target.files)}
                        />
                        <Button
                          type="button"
                          variant="secondary"
                          className="!px-3 !py-1.5 text-xs"
                          disabled={enviando}
                          onClick={() => fileAgregarRef.current?.click()}
                        >
                          <ImagePlus size={14} />
                          {enviando && progreso ? progreso : "Agregar evidencia"}
                        </Button>
                      </>
                    ) : null}
                  </div>
                  <div className="mt-2">
                    {peticion.evidenciaUrls.length > 0 ? (
                      gridEvidencia(peticion.evidenciaUrls)
                    ) : (
                      <p className="text-xs text-zinc-500">
                        Sin evidencia. Agrega fotos o video de cómo quedó.
                      </p>
                    )}
                  </div>
                </div>
              </section>
            ) : null}

            {/* Registros viejos marcados "no procede": solo lectura */}
            {peticion.estatus === "no_procede" && peticion.motivoNoProcede ? (
              <section className="rounded-2xl border border-zinc-200 bg-zinc-50 p-4">
                <Etiqueta>Motivo de cierre</Etiqueta>
                <p className="mt-0.5 whitespace-pre-wrap text-sm leading-6 text-zinc-700">
                  {peticion.motivoNoProcede}
                </p>
              </section>
            ) : null}

            {/* Pendiente: marcar como cumplida */}
            {pendiente && !soloLectura ? (
              <form
                onSubmit={(e) => void onMarcarCumplida(e)}
                className="space-y-3 rounded-2xl border border-emerald-100 bg-emerald-50/40 p-4"
              >
                <div>
                  <p className="text-sm font-semibold text-zinc-900">
                    Marcar como cumplida
                  </p>
                  <p className="mt-0.5 text-xs leading-5 text-zinc-500">
                    Llena lo que se hizo y sube las fotos o el video de cómo quedó.
                  </p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Fecha en que se resolvió">
                    <Input
                      type="date"
                      value={fecha}
                      max={hoyIso()}
                      onChange={(e) => setFecha(e.target.value)}
                    />
                  </Field>
                  <Field label="Quién lo resolvió">
                    <Input
                      value={resueltoPor}
                      onChange={(e) => setResueltoPor(e.target.value)}
                      placeholder="Persona, área o dependencia"
                    />
                  </Field>
                </div>
                <Field label="Qué se hizo">
                  <Textarea
                    rows={3}
                    value={descripcion}
                    onChange={(e) => setDescripcion(e.target.value)}
                    placeholder="Ej. Se entregaron 20 láminas a la familia el sábado."
                  />
                </Field>
                <Field label="Evidencia (fotos o video)">
                  {peticion.evidenciaUrls.length > 0 ? (
                    <div className="mb-2">{gridEvidencia(peticion.evidenciaUrls)}</div>
                  ) : null}
                  <input
                    ref={fileFormRef}
                    type="file"
                    multiple
                    accept={ACCEPT_EVIDENCIA}
                    className="hidden"
                    onChange={(e) => agregarAlFormulario(e.target.files)}
                  />
                  <button
                    type="button"
                    disabled={enviando}
                    onClick={() => fileFormRef.current?.click()}
                    className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-zinc-300 bg-white px-4 py-4 text-sm font-medium text-zinc-600 transition-colors hover:border-guinda/40 hover:bg-guinda/[0.03] hover:text-guinda disabled:opacity-50"
                  >
                    <ImagePlus size={16} />
                    Elegir fotos o video
                  </button>
                  <p className="mt-1 text-xs text-zinc-400">
                    Puedes elegir varias. Fotos hasta 8 MB, video hasta 50 MB.
                  </p>
                  {archivos.length > 0 ? (
                    <ul className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4">
                      {archivos.map((a) => (
                        <li
                          key={a.id}
                          className="relative overflow-hidden rounded-xl border border-zinc-200 bg-zinc-50"
                        >
                          <button
                            type="button"
                            onClick={() => setPreview({ url: a.url, adjunta: false })}
                            className="block w-full cursor-zoom-in"
                            aria-label={`Ver ${a.file.name}`}
                          >
                            {a.video ? (
                              <span className="relative block h-24 w-full">
                                <video
                                  src={a.url}
                                  muted
                                  playsInline
                                  preload="metadata"
                                  className="h-full w-full object-cover"
                                />
                                <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
                                  <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-tinta/70 text-white">
                                    <Play size={14} fill="currentColor" />
                                  </span>
                                </span>
                              </span>
                            ) : (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={a.url}
                                alt={a.file.name}
                                className="h-24 w-full object-cover"
                              />
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={enviando}
                            onClick={() => quitarLocal(a.id)}
                            className="absolute right-1.5 top-1.5 inline-flex h-7 w-7 items-center justify-center rounded-full bg-white/95 text-zinc-600 shadow-sm ring-1 ring-zinc-200 transition-colors hover:bg-guinda hover:text-white disabled:opacity-50"
                            aria-label={`Quitar ${a.file.name}`}
                          >
                            <X size={13} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </Field>
                <Button
                  type="submit"
                  className="w-full !bg-emerald-600 !shadow-[0_8px_20px_-8px_rgba(5,150,105,0.55)] hover:!bg-emerald-700"
                  disabled={enviando || Boolean(falta)}
                >
                  <Check size={16} />
                  {enviando ? progreso || "Guardando…" : "Marcar como cumplida"}
                </Button>
                {falta && !enviando ? (
                  <p className="text-center text-xs text-zinc-500">{falta}</p>
                ) : null}
              </form>
            ) : null}

            {puedeReclasificar && !soloLectura ? (
              <div className="border-t border-zinc-100 pt-3">
                <button
                  type="button"
                  onClick={() => setReclasificarAbierto((v) => !v)}
                  className="flex w-full items-center justify-between text-xs font-medium text-zinc-500 transition-colors hover:text-zinc-700"
                >
                  Reclasificar complejidad
                  <ChevronDown
                    size={14}
                    className={`transition-transform ${reclasificarAbierto ? "rotate-180" : ""}`}
                  />
                </button>
                {reclasificarAbierto ? (
                  <form className="mt-3 space-y-3" onSubmit={(e) => void onReclasificar(e)}>
                    <Field label="Complejidad">
                      <Select
                        value={complejidad}
                        onChange={(e) => setComplejidad(e.target.value as Complejidad)}
                      >
                        {COMPLEJIDADES.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.nombre}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <p className="text-xs leading-5 text-zinc-500">
                      Si pasa a estructural, sale de Cumplimientos y queda como
                      compromiso de gobierno.
                    </p>
                    <Button
                      type="submit"
                      variant="secondary"
                      disabled={enviando || complejidad === peticion.complejidad}
                    >
                      Guardar complejidad
                    </Button>
                  </form>
                ) : null}
              </div>
            ) : null}
              </>
            )}
          </div>
          {captura?.puedeBandeja ? (
            <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-zinc-100 px-5 py-3">
              <Link href={`/bandeja/${peticion.loteId}`}>
                <Button type="button" variant="secondary">
                  Ver lote
                </Button>
              </Link>
              <Link href={`/bandeja/${peticion.loteId}/${peticion.documentoId}`}>
                <Button type="button" variant="secondary">
                  Editar captura
                </Button>
              </Link>
            </div>
          ) : null}
        </Card>

        {preview ? (
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-6">
            <button
              type="button"
              className="absolute inset-0 bg-tinta/70"
              aria-label="Cerrar evidencia"
              onClick={() => setPreview(null)}
            />
            <div className="relative z-10 flex max-h-[92dvh] w-full max-w-3xl flex-col">
              <div className="mb-2 flex items-center justify-end gap-2">
                {preview.adjunta && editarEvidencia ? (
                  <button
                    type="button"
                    disabled={enviando}
                    onClick={() => void quitarEvidencia(preview.url)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-guinda shadow-sm transition-colors hover:bg-guinda hover:text-white disabled:opacity-50"
                  >
                    <Trash2 size={14} /> Eliminar
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setPreview(null)}
                  className="rounded-full bg-white p-1.5 text-zinc-700 shadow-sm transition-colors hover:bg-zinc-100"
                  aria-label="Cerrar evidencia"
                >
                  <X size={16} />
                </button>
              </div>
              {preview.adjunta ? (
                <EvidenciaMedia
                  url={preview.url}
                  alt="Evidencia ampliada"
                  mode="preview"
                  className="max-h-[min(82dvh,860px)] w-full rounded-2xl bg-zinc-950 object-contain"
                />
              ) : archivos.find((a) => a.url === preview.url)?.video ? (
                <video
                  src={preview.url}
                  controls
                  autoPlay
                  playsInline
                  className="max-h-[min(82dvh,860px)] w-full rounded-2xl bg-zinc-950 object-contain"
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={preview.url}
                  alt="Vista previa"
                  className="max-h-[min(82dvh,860px)] w-full rounded-2xl bg-zinc-950 object-contain"
                />
              )}
            </div>
          </div>
        ) : null}
      </div>

      <AvisoExito
        abierto={exito !== null}
        titulo={exito ?? ""}
        mensaje={`Folio ${peticion.folio}`}
        onCerrar={() => setExito(null)}
      />
    </>
  );
}
