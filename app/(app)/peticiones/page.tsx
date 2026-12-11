"use client";

import { EvidenciaMedia } from "@/components/cumplimientos/EvidenciaMedia";
import { FilterCombobox } from "@/components/FilterCombobox";
import { BotonWhatsApp } from "@/components/peticiones/ModalWhatsApp";
import { PanelCaso } from "@/components/resoluciones/PanelCaso";
import { BadgeEstatus } from "@/components/resoluciones/estatus";
import { Button, Card, Input, Select } from "@/components/ui";
import { buscarPeticiones, indexarPeticiones } from "@/lib/busqueda-peticion";
import {
  CATEGORIA_POR_ID,
  CATEGORIAS,
  COMPLEJIDADES,
  ESTATUS_PETICION,
  ORIGENES_CAPTURA,
  URGENCIAS,
} from "@/lib/catalogos";
import { esPendientePipeline } from "@/lib/cumplimiento";
import { antiguedad, fechaCorta } from "@/lib/fechas-caso";
import { DISTRITOS_FEDERALES, DISTRITOS_LOCALES, nombreZona } from "@/lib/geo";
import { MUNICIPIOS_GUERRERO } from "@/lib/geografia-guerrero";
import { nombreMunicipio } from "@/lib/lote-titulo";
import {
  PLANTILLAS_DEFAULT,
  normalizarPlantillas,
  type PlantillasConfig,
} from "@/lib/plantillas-default";
import { useSession } from "@/lib/session";
import type { PeticionConsultaDto } from "@/lib/types";
import { puedeAbrirWhatsApp, telefonoVisibleConsulta } from "@/lib/whatsapp-acuse";
import { Check, Download } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";

type Vista = "todas" | "pendientes" | "cumplidas";
type FormatoCumplidas = "lista" | "fotos";

const VISTAS: { id: Vista; label: string }[] = [
  { id: "todas", label: "Todas" },
  { id: "pendientes", label: "Pendientes" },
  { id: "cumplidas", label: "Cumplidas" },
];

/** Acepta también las vistas de la antigua pantalla de Cumplimientos. */
function vistaDesdeUrl(valor: string | null): Vista {
  if (valor === "pendientes" || valor === "sin_cumplir") return "pendientes";
  if (valor === "cumplidas") return "cumplidas";
  return "todas";
}

function etiquetaEvento(valor: string) {
  const nombre = valor.trim();
  if (!nombre || nombre.toLowerCase() === "no aplica") return "Sin evento";
  return nombre;
}

function PeticionesContent() {
  const { rol } = useSession();
  const searchParams = useSearchParams();
  const puedeBandeja = rol === "cuantiva" || rol === "admin";
  const puedeAsignar = rol === "operador" || rol === "admin";
  const puedeMarcar = rol === "cuantiva" || rol === "operador" || rol === "admin";
  const soloLectura = rol === "candidata";

  const [peticiones, setPeticiones] = useState<PeticionConsultaDto[]>([]);
  const [operadores, setOperadores] = useState<
    { id: string; email: string; displayName: string | null }[]
  >([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [vista, setVista] = useState<Vista>(() =>
    vistaDesdeUrl(searchParams.get("vista")),
  );
  const [formatoCumplidas, setFormatoCumplidas] = useState<FormatoCumplidas>("lista");
  const [abiertaId, setAbiertaId] = useState<string | null>(null);
  const [seleccion, setSeleccion] = useState<Set<string>>(new Set());
  const [operadorLote, setOperadorLote] = useState("");
  const [busqueda, setBusqueda] = useState("");
  const [categoriaId, setCategoriaId] = useState(() => searchParams.get("categoria") ?? "");
  const [cveMun, setCveMun] = useState(() => searchParams.get("municipio") ?? "");
  const [distLocal, setDistLocal] = useState(() => searchParams.get("distLocal") ?? "");
  const [distFederal, setDistFederal] = useState(
    () => searchParams.get("distFederal") ?? "",
  );
  const [complejidad, setComplejidad] = useState(
    () => searchParams.get("complejidad") ?? "",
  );
  const [estatus, setEstatus] = useState(() => searchParams.get("estatus") ?? "");
  const [origen, setOrigen] = useState(() => searchParams.get("origen") ?? "");
  const [urgencia, setUrgencia] = useState(() => searchParams.get("urgencia") ?? "");
  const [evento, setEvento] = useState(() => searchParams.get("evento") ?? "");
  const [plantillas, setPlantillas] = useState<PlantillasConfig>(PLANTILLAS_DEFAULT);
  const [exportando, setExportando] = useState(false);

  const descargarExcel = useCallback(async () => {
    setExportando(true);
    setError("");
    try {
      const res = await fetch("/api/peticiones/exportar");
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? "No se pudo descargar el Excel");
        return;
      }
      const disposition = res.headers.get("Content-Disposition") ?? "";
      const nombre =
        /filename="([^"]+)"/.exec(disposition)?.[1] ?? "peticiones-transcritas.xlsx";
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = nombre;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setError("No se pudo descargar el Excel");
    } finally {
      setExportando(false);
    }
  }, []);

  const cargar = useCallback(async () => {
    try {
      const res = await fetch("/api/peticiones");
      const data = (await res.json()) as PeticionConsultaDto[] | { error?: string };
      if (!res.ok || !Array.isArray(data)) {
        setError(
          !Array.isArray(data) && data.error
            ? data.error
            : "No se pudieron cargar las peticiones",
        );
        return;
      }
      setError("");
      setPeticiones(data);
    } catch {
      setError("No se pudieron cargar las peticiones");
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  useEffect(() => {
    let vivo = true;
    fetch("/api/config")
      .then((r) => r.json())
      .then((d: { plantillas?: unknown }) => {
        if (!vivo || !d.plantillas) return;
        setPlantillas(normalizarPlantillas(d.plantillas));
      })
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, []);

  // Solo quien asigna necesita la lista de operadores.
  useEffect(() => {
    if (!puedeAsignar) return;
    let vivo = true;
    fetch("/api/cumplimientos/operadores")
      .then((r) => (r.ok ? r.json() : []))
      .then((ops: unknown) => {
        if (vivo && Array.isArray(ops)) setOperadores(ops as typeof operadores);
      })
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [puedeAsignar]);

  const municipiosOpciones = useMemo(() => {
    const claves = new Set(peticiones.map((p) => p.cveMun));
    return [...claves]
      .map((clave) => ({
        id: clave,
        label: nombreMunicipio(clave),
        meta: MUNICIPIOS_GUERRERO.find((m) => m.cveMun === clave)?.region,
      }))
      .sort((a, b) => a.label.localeCompare(b.label, "es"));
  }, [peticiones]);

  const eventosOpciones = useMemo(() => {
    const set = new Set(peticiones.map((p) => etiquetaEvento(p.eventoOrigen)));
    return [...set]
      .sort((a, b) => a.localeCompare(b, "es"))
      .map((e) => ({ id: e, label: e }));
  }, [peticiones]);

  const indice = useMemo(() => indexarPeticiones(peticiones), [peticiones]);

  const filtradas = useMemo(() => {
    return buscarPeticiones(indice, busqueda).filter((p) => {
      if (categoriaId && p.categoriaId !== categoriaId) return false;
      if (cveMun && p.cveMun !== cveMun) return false;
      if (distLocal && p.distritoLocal !== distLocal) return false;
      if (distFederal && p.distritoFederal !== distFederal) return false;
      if (complejidad && p.complejidad !== complejidad) return false;
      if (estatus && p.estatus !== estatus) return false;
      if (origen && p.origenCaptura !== origen) return false;
      if (urgencia && p.urgencia !== urgencia) return false;
      if (evento && etiquetaEvento(p.eventoOrigen) !== evento) return false;
      return true;
    });
  }, [indice, busqueda, categoriaId, cveMun, distLocal, distFederal, complejidad, estatus, origen, urgencia, evento]);

  // Pendientes: las más viejas primero (las que más urge atender).
  const pendientes = useMemo(
    () =>
      filtradas
        .filter((p) => esPendientePipeline(p))
        .sort((a, b) => a.fechaCaptura.localeCompare(b.fechaCaptura)),
    [filtradas],
  );
  const cumplidas = useMemo(
    () => filtradas.filter((p) => p.estatus === "cumplida"),
    [filtradas],
  );
  const lista =
    vista === "pendientes" ? pendientes : vista === "cumplidas" ? cumplidas : filtradas;
  const conteo: Record<Vista, number> = {
    todas: filtradas.length,
    pendientes: pendientes.length,
    cumplidas: cumplidas.length,
  };

  const hayFiltros =
    busqueda.trim() !== "" ||
    categoriaId !== "" ||
    cveMun !== "" ||
    distLocal !== "" ||
    distFederal !== "" ||
    complejidad !== "" ||
    estatus !== "" ||
    origen !== "" ||
    urgencia !== "" ||
    evento !== "";

  const seleccionable = vista === "pendientes" && puedeAsignar;
  const abierta = peticiones.find((p) => p.id === abiertaId) ?? null;

  const actualizarLocal = useCallback((p: PeticionConsultaDto) => {
    setPeticiones((prev) => prev.map((x) => (x.id === p.id ? p : x)));
  }, []);

  async function asignarLote() {
    if (seleccion.size === 0 || !operadorLote) return;
    setError("");
    try {
      const res = await fetch("/api/cumplimientos/asignar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ peticionIds: [...seleccion], operadorId: operadorLote }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? "No se pudo asignar");
        return;
      }
      const op = operadores.find((o) => o.id === operadorLote);
      const nombre = op?.displayName?.trim() || op?.email || null;
      setPeticiones((prev) =>
        prev.map((p) =>
          seleccion.has(p.id) && p.complejidad !== "estructural"
            ? { ...p, responsableAsignado: operadorLote, responsableNombre: nombre }
            : p,
        ),
      );
      setSeleccion(new Set());
    } catch {
      setError("No se pudo asignar");
    }
  }

  function limpiarFiltros() {
    setBusqueda("");
    setCategoriaId("");
    setCveMun("");
    setDistLocal("");
    setDistFederal("");
    setComplejidad("");
    setEstatus("");
    setOrigen("");
    setUrgencia("");
    setEvento("");
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.15em] text-guinda">
            Gestión y consulta
          </p>
          <h1 className="text-3xl font-semibold tracking-tight text-zinc-900">
            Peticiones
          </h1>
          <p className="mt-1 text-sm text-zinc-500">
            {cargando
              ? "Cargando…"
              : `${filtradas.length} peticiones · ${pendientes.length} pendientes · ${cumplidas.length} cumplidas`}
            {soloLectura ? " · solo lectura" : ""}
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          onClick={() => void descargarExcel()}
          disabled={exportando || cargando || peticiones.length === 0}
          className="disabled:opacity-50"
          title="Descarga todas las peticiones transcritas, sin aplicar filtros"
        >
          <Download className="h-4 w-4" aria-hidden />
          {exportando ? "Generando…" : "Descargar Excel"}
        </Button>
      </div>

      <div className="space-y-2">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="w-full sm:max-w-sm">
            <Input
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar folio, nombre, teléfono o texto…"
            />
          </div>
          {hayFiltros ? (
            <button
              type="button"
              onClick={limpiarFiltros}
              className="shrink-0 text-sm font-medium text-guinda transition-colors hover:underline"
            >
              Limpiar
            </button>
          ) : null}
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <FilterCombobox
            value={categoriaId}
            onChange={setCategoriaId}
            options={CATEGORIAS.map((c) => ({ id: c.id, label: c.nombre }))}
            placeholder="Todas las categorías"
            emptyLabel="Todas las categorías"
            searchPlaceholder="Buscar categoría…"
          />
          <FilterCombobox
            value={cveMun}
            onChange={setCveMun}
            options={municipiosOpciones}
            placeholder="Todos los municipios"
            emptyLabel="Todos los municipios"
            searchPlaceholder="Buscar municipio…"
          />
          <FilterCombobox
            value={distLocal}
            onChange={setDistLocal}
            options={DISTRITOS_LOCALES.map((d) => ({ id: d.clave, label: d.nombre }))}
            placeholder="Todo dist. local"
            emptyLabel="Todo dist. local"
            searchPlaceholder="Buscar distrito…"
          />
          <FilterCombobox
            value={distFederal}
            onChange={setDistFederal}
            options={DISTRITOS_FEDERALES.map((d) => ({ id: d.clave, label: d.nombre }))}
            placeholder="Todo dist. federal"
            emptyLabel="Todo dist. federal"
            searchPlaceholder="Buscar distrito…"
          />
          <FilterCombobox
            value={estatus}
            onChange={setEstatus}
            options={ESTATUS_PETICION.map((e) => ({ id: e.id, label: e.nombre }))}
            placeholder="Todo estatus"
            emptyLabel="Todo estatus"
            searchPlaceholder="Buscar…"
          />
          <FilterCombobox
            value={complejidad}
            onChange={setComplejidad}
            options={COMPLEJIDADES.map((c) => ({ id: c.id, label: c.nombre }))}
            placeholder="Toda complejidad"
            emptyLabel="Toda complejidad"
            searchPlaceholder="Buscar…"
          />
          <FilterCombobox
            value={urgencia}
            onChange={setUrgencia}
            options={URGENCIAS.map((u) => ({ id: u.id, label: u.nombre }))}
            placeholder="Toda urgencia"
            emptyLabel="Toda urgencia"
            searchPlaceholder="Buscar…"
          />
          <FilterCombobox
            value={origen}
            onChange={setOrigen}
            options={ORIGENES_CAPTURA.map((o) => ({ id: o.id, label: o.nombre }))}
            placeholder="Todo origen"
            emptyLabel="Todo origen"
            searchPlaceholder="Buscar…"
          />
          <FilterCombobox
            value={evento}
            onChange={setEvento}
            options={eventosOpciones}
            placeholder="Todos los eventos"
            emptyLabel="Todos los eventos"
            searchPlaceholder="Buscar evento…"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex flex-wrap gap-0.5 rounded-full border border-zinc-200 bg-white p-1"
          role="tablist"
          aria-label="Estado de las peticiones"
        >
          {VISTAS.map((v) => {
            const activa = vista === v.id;
            return (
              <button
                key={v.id}
                type="button"
                role="tab"
                aria-selected={activa}
                onClick={() => {
                  setVista(v.id);
                  setSeleccion(new Set());
                }}
                className={`inline-flex h-[34px] items-center gap-2 rounded-full px-3.5 text-[13px] font-semibold transition-colors duration-150 ease-out ${
                  activa ? "bg-guinda text-white" : "text-zinc-500 hover:text-zinc-900"
                }`}
              >
                {v.label}
                <span
                  className={`inline-flex h-5 min-w-[22px] items-center justify-center rounded-full px-1.5 text-xs ${
                    activa ? "bg-white/20" : "bg-zinc-100"
                  }`}
                >
                  {conteo[v.id]}
                </span>
              </button>
            );
          })}
        </div>
        {vista === "cumplidas" ? (
          <div className="inline-flex gap-1 rounded-full bg-white p-1">
            {(
              [
                ["lista", "Lista"],
                ["fotos", "Fotos"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFormatoCumplidas(id)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-colors duration-150 ease-out ${
                  formatoCumplidas === id ? "bg-zinc-900 text-white" : "text-zinc-600"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {error ? (
        <p className="text-sm text-guinda" role="alert">
          {error}
        </p>
      ) : null}

      {seleccionable && seleccion.size > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-zinc-100 bg-white px-3 py-2">
          <p className="text-sm text-zinc-600">{seleccion.size} seleccionadas</p>
          <Select
            className="max-w-xs"
            value={operadorLote}
            onChange={(e) => setOperadorLote(e.target.value)}
          >
            <option value="">Asignar a…</option>
            {operadores.map((o) => (
              <option key={o.id} value={o.id}>
                {o.displayName?.trim() || o.email}
              </option>
            ))}
          </Select>
          <Button type="button" disabled={!operadorLote} onClick={() => void asignarLote()}>
            Asignar
          </Button>
        </div>
      ) : null}

      {vista === "cumplidas" && formatoCumplidas === "fotos" ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {cumplidas.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setAbiertaId(p.id)}
              className="overflow-hidden rounded-2xl border border-zinc-100 bg-white text-left shadow-[0_1px_2px_rgba(28,10,18,0.04)] transition-shadow hover:ring-1 hover:ring-guinda/30"
            >
              {p.evidenciaUrls[0] ? (
                <EvidenciaMedia url={p.evidenciaUrls[0]} className="h-36 w-full object-cover" />
              ) : (
                <div className="flex h-36 items-center justify-center bg-zinc-50 text-xs text-zinc-400">
                  Sin foto
                </div>
              )}
              <div className="p-3">
                <p className="font-mono text-xs text-zinc-500">{p.folio}</p>
                <p className="truncate text-sm font-medium">{p.ciudadanoNombre}</p>
                <p className="text-xs text-zinc-400">
                  {nombreMunicipio(p.cveMun)} · {CATEGORIA_POR_ID[p.categoriaId]?.nombre}
                </p>
              </div>
            </button>
          ))}
          {cumplidas.length === 0 && !cargando ? (
            <p className="col-span-full text-sm text-zinc-500">
              Aún no hay peticiones cumplidas con estos filtros.
            </p>
          ) : null}
        </div>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[1100px] text-left text-sm">
            <thead className="border-b border-zinc-200 bg-zinc-50 text-xs uppercase text-zinc-500">
              <tr>
                {seleccionable ? <th className="w-10 px-3 py-3" /> : null}
                <th className="px-3 py-3">Folio</th>
                <th className="px-3 py-3">Recibida</th>
                <th className="px-3 py-3">Ciudadano</th>
                <th className="px-3 py-3">Lugar</th>
                <th className="px-3 py-3">Descripción</th>
                <th className="px-3 py-3">Categoría</th>
                <th className="px-3 py-3">Complejidad</th>
                <th className="px-3 py-3">Estatus</th>
                {vista === "pendientes" ? (
                  <th className="px-3 py-3">Asignado</th>
                ) : (
                  <th className="px-3 py-3">Urgencia</th>
                )}
                <th className="px-3 py-3">Teléfono</th>
                {vista === "pendientes" && puedeMarcar ? <th className="px-3 py-3" /> : null}
              </tr>
            </thead>
            <tbody>
              {lista.map((p) => {
                const tel = telefonoVisibleConsulta(p);
                const descripcion = p.descripcion.trim() || "N/A";
                return (
                  <tr
                    key={p.id}
                    onClick={() => setAbiertaId(p.id)}
                    className={`cursor-pointer border-b border-zinc-100 transition-colors ${
                      p.id === abiertaId ? "bg-guinda/5" : "hover:bg-zinc-50"
                    }`}
                  >
                    {seleccionable ? (
                      <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={seleccion.has(p.id)}
                          onChange={() => {
                            setSeleccion((prev) => {
                              const next = new Set(prev);
                              if (next.has(p.id)) next.delete(p.id);
                              else next.add(p.id);
                              return next;
                            });
                          }}
                          className="accent-guinda"
                          aria-label={`Seleccionar ${p.folio}`}
                        />
                      </td>
                    ) : null}
                    <td className="px-3 py-2 font-mono text-xs text-guinda">{p.folio}</td>
                    <td className="px-3 py-2">
                      <span className="text-zinc-700">{fechaCorta(p.fechaCaptura)}</span>
                      {esPendientePipeline(p) ? (
                        <span className="block text-[11px] text-zinc-400">
                          {antiguedad(p.fechaCaptura)}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2">{p.ciudadanoNombre}</td>
                    <td className="px-3 py-2">
                      <span>{nombreMunicipio(p.cveMun)}</span>
                      <span className="block text-[11px] text-zinc-400">
                        {p.distritoLocal
                          ? nombreZona(p.distritoLocal, "local")
                          : "Sin dist. local"}
                        {p.ubicacionLabel ? ` · ${p.ubicacionLabel}` : ""}
                      </span>
                    </td>
                    <td className="max-w-xs px-3 py-2 text-zinc-700">
                      <span className="line-clamp-2" title={descripcion}>
                        {descripcion}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      {CATEGORIA_POR_ID[p.categoriaId]?.nombre}
                      {p.alcance === "colectivo" ? (
                        <span className="ml-2 rounded-full bg-magenta/10 px-2 py-0.5 text-[10px] text-magenta">
                          COMUNITARIA
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 capitalize">{p.complejidad}</td>
                    <td className="px-3 py-2">
                      <BadgeEstatus estatus={p.estatus} />
                    </td>
                    {vista === "pendientes" ? (
                      <td className="px-3 py-2 text-zinc-500">
                        {p.responsableNombre ?? "Sin asignar"}
                      </td>
                    ) : (
                      <td className="px-3 py-2">
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${
                            p.urgencia === "alta"
                              ? "bg-brasa/10 text-brasa"
                              : p.urgencia === "media"
                                ? "bg-ambar/15 text-[#a05a10]"
                                : "text-zinc-500"
                          }`}
                        >
                          {p.urgencia}
                        </span>
                      </td>
                    )}
                    <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                      {puedeAbrirWhatsApp(p) ? (
                        <BotonWhatsApp peticion={p} plantillas={plantillas} variante="lista" />
                      ) : (
                        <span
                          className={
                            tel === "Sin teléfono" ? "text-zinc-400" : "text-zinc-700 tabular-nums"
                          }
                        >
                          {tel}
                        </span>
                      )}
                    </td>
                    {vista === "pendientes" && puedeMarcar ? (
                      <td className="px-3 py-2">
                        <Button
                          type="button"
                          variant="secondary"
                          className="!px-3 !py-1 text-xs"
                          onClick={(e) => {
                            e.stopPropagation();
                            setAbiertaId(p.id);
                          }}
                        >
                          <Check size={14} /> Marcar cumplida
                        </Button>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {cargando ? (
            <p className="px-4 py-8 text-center text-sm text-zinc-500">Cargando…</p>
          ) : lista.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-zinc-500">
              {peticiones.length === 0
                ? "Aún no hay peticiones capturadas."
                : vista === "pendientes"
                  ? "No hay peticiones pendientes con estos filtros."
                  : "No hay peticiones que coincidan."}
            </p>
          ) : null}
        </Card>
      )}

      {abierta ? (
        <PanelCaso
          key={abierta.id}
          peticion={abierta}
          onCerrar={() => setAbiertaId(null)}
          onActualizada={actualizarLocal}
          puedeReclasificar={puedeAsignar}
          soloLectura={soloLectura}
          captura={{ puedeBandeja, plantillas }}
        />
      ) : null}
    </div>
  );
}

export default function PeticionesPage() {
  return (
    <Suspense fallback={null}>
      <PeticionesContent />
    </Suspense>
  );
}
