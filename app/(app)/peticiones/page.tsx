"use client";

import { FilterCombobox } from "@/components/FilterCombobox";
import { DetallePeticion } from "@/components/peticiones/DetallePeticion";
import { BotonWhatsApp } from "@/components/peticiones/ModalWhatsApp";
import { Button, Card, Input } from "@/components/ui";
import { CATEGORIA_POR_ID, CATEGORIAS, COLONIA_POR_ID, COMPLEJIDADES, ESTATUS_PETICION, ORIGENES_CAPTURA } from "@/lib/catalogos";
import {
  DISTRITOS_FEDERALES,
  DISTRITOS_LOCALES,
  nombreZona,
} from "@/lib/geo";
import { MUNICIPIOS_GUERRERO } from "@/lib/geografia-guerrero";
import { nombreMunicipio } from "@/lib/lote-titulo";
import { PLANTILLAS_DEFAULT, normalizarPlantillas } from "@/lib/plantillas-default";
import { useSession } from "@/lib/session";
import type { PlantillasConfig } from "@/lib/services/config";
import type { PeticionConsultaDto } from "@/lib/types";
import {
  puedeAbrirWhatsApp,
  telefonoVisibleConsulta,
} from "@/lib/whatsapp-acuse";
import { Download } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";

const ETIQUETA_TIPO: Record<string, string> = {
  peticion: "Petición",
  queja: "Queja",
  propuesta: "Propuesta",
  requerimiento: "Requerimiento",
  reconocimiento: "Reconocimiento",
};

function etiquetaColonia(coloniaId: string | null) {
  if (!coloniaId?.trim()) return "N/A";
  return COLONIA_POR_ID[coloniaId]?.nombre ?? "N/A";
}

function PeticionesContent() {
  const { rol } = useSession();
  const searchParams = useSearchParams();
  const puedeBandeja = rol === "cuantiva" || rol === "admin";

  const [peticiones, setPeticiones] = useState<PeticionConsultaDto[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [seleccionadaId, setSeleccionadaId] = useState<string | null>(null);
  const [busqueda, setBusqueda] = useState("");
  const [categoriaId, setCategoriaId] = useState(
    () => searchParams.get("categoria") ?? "",
  );
  const [cveMun, setCveMun] = useState(() => searchParams.get("municipio") ?? "");
  const [distLocal, setDistLocal] = useState(
    () => searchParams.get("distLocal") ?? "",
  );
  const [distFederal, setDistFederal] = useState(
    () => searchParams.get("distFederal") ?? "",
  );
  const [complejidad, setComplejidad] = useState(
    () => searchParams.get("complejidad") ?? "",
  );
  const [estatus, setEstatus] = useState(() => searchParams.get("estatus") ?? "");
  const [origen, setOrigen] = useState(() => searchParams.get("origen") ?? "");
  const [plantillas, setPlantillas] =
    useState<PlantillasConfig>(PLANTILLAS_DEFAULT);
  const [exportando, setExportando] = useState(false);

  const descargarExcel = useCallback(async () => {
    setExportando(true);
    setError("");
    try {
      const res = await fetch("/api/peticiones/exportar");
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        setError(data.error ?? "No se pudo descargar el Excel");
        return;
      }
      const disposition = res.headers.get("Content-Disposition") ?? "";
      const nombre =
        /filename="([^"]+)"/.exec(disposition)?.[1] ??
        "peticiones-transcritas.xlsx";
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
    setError("");
    try {
      const res = await fetch("/api/peticiones");
      const data = (await res.json()) as
        | PeticionConsultaDto[]
        | { error?: string };
      if (!res.ok || !Array.isArray(data)) {
        setError(
          !Array.isArray(data) && data.error
            ? data.error
            : "No se pudieron cargar las peticiones",
        );
        return;
      }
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

  const municipiosConDatos = useMemo(() => {
    const claves = new Set(peticiones.map((p) => p.cveMun));
    return [...claves]
      .map((clave) => ({
        id: clave,
        label: nombreMunicipio(clave),
        meta: MUNICIPIOS_GUERRERO.find((m) => m.cveMun === clave)?.region,
      }))
      .sort((a, b) => a.label.localeCompare(b.label, "es"));
  }, [peticiones]);

  const categoriasOpciones = useMemo(
    () => CATEGORIAS.map((c) => ({ id: c.id, label: c.nombre })),
    [],
  );
  const complejidadOpciones = useMemo(
    () => COMPLEJIDADES.map((c) => ({ id: c.id, label: c.nombre })),
    [],
  );
  const estatusOpciones = useMemo(
    () => ESTATUS_PETICION.map((e) => ({ id: e.id, label: e.nombre })),
    [],
  );
  const origenOpciones = useMemo(
    () => ORIGENES_CAPTURA.map((o) => ({ id: o.id, label: o.nombre })),
    [],
  );

  const filtradas = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return peticiones.filter((p) => {
      if (categoriaId && p.categoriaId !== categoriaId) return false;
      if (cveMun && p.cveMun !== cveMun) return false;
      if (distLocal && p.distritoLocal !== distLocal) return false;
      if (distFederal && p.distritoFederal !== distFederal) return false;
      if (complejidad && p.complejidad !== complejidad) return false;
      if (estatus && p.estatus !== estatus) return false;
      if (origen && p.origenCaptura !== origen) return false;
      if (!q) return true;
      const mun = nombreMunicipio(p.cveMun);
      const cat = CATEGORIA_POR_ID[p.categoriaId]?.nombre ?? "";
      const colonia = etiquetaColonia(p.coloniaId).toLowerCase();
      return (
        p.folio.toLowerCase().includes(q) ||
        p.ciudadanoNombre.toLowerCase().includes(q) ||
        p.ciudadanoDomicilio.toLowerCase().includes(q) ||
        p.descripcion.toLowerCase().includes(q) ||
        mun.toLowerCase().includes(q) ||
        cat.toLowerCase().includes(q) ||
        colonia.includes(q) ||
        p.subcategorias.some((s) => s.toLowerCase().includes(q))
      );
    });
  }, [peticiones, busqueda, categoriaId, cveMun, distLocal, distFederal, complejidad, estatus, origen]);

  const hayFiltros =
    busqueda.trim() !== "" ||
    categoriaId !== "" ||
    cveMun !== "" ||
    distLocal !== "" ||
    distFederal !== "" ||
    complejidad !== "" ||
    estatus !== "" ||
    origen !== "";
  const seleccionada =
    peticiones.find((p) => p.id === seleccionadaId) ?? null;

  return (
    <div className="space-y-4">
      <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.15em] text-guinda">
              Gestión y consulta
            </p>
            <h1 className="text-3xl font-semibold tracking-tight text-zinc-900">
              {cargando ? "Peticiones" : `${filtradas.length} peticiones`}
            </h1>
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
                placeholder="Buscar folio, nombre o texto…"
              />
            </div>
            {hayFiltros ? (
              <button
                type="button"
                onClick={() => {
                  setBusqueda("");
                  setCategoriaId("");
                  setCveMun("");
                  setDistLocal("");
                  setDistFederal("");
                  setComplejidad("");
                  setEstatus("");
                  setOrigen("");
                }}
                className="shrink-0 text-sm font-medium text-guinda transition-colors hover:underline"
              >
                Limpiar
              </button>
            ) : null}
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
            <FilterCombobox
              value={categoriaId}
              onChange={setCategoriaId}
              options={categoriasOpciones}
              placeholder="Todas las categorías"
              emptyLabel="Todas las categorías"
              searchPlaceholder="Buscar categoría…"
            />
            <FilterCombobox
              value={cveMun}
              onChange={setCveMun}
              options={municipiosConDatos}
              placeholder="Todos los municipios"
              emptyLabel="Todos los municipios"
              searchPlaceholder="Buscar municipio…"
            />
            <FilterCombobox
              value={distLocal}
              onChange={setDistLocal}
              options={DISTRITOS_LOCALES.map((d) => ({
                id: d.clave,
                label: d.nombre,
              }))}
              placeholder="Todo dist. local"
              emptyLabel="Todo dist. local"
              searchPlaceholder="Buscar distrito…"
            />
            <FilterCombobox
              value={distFederal}
              onChange={setDistFederal}
              options={DISTRITOS_FEDERALES.map((d) => ({
                id: d.clave,
                label: d.nombre,
              }))}
              placeholder="Todo dist. federal"
              emptyLabel="Todo dist. federal"
              searchPlaceholder="Buscar distrito…"
            />
            <FilterCombobox
              value={complejidad}
              onChange={setComplejidad}
              options={complejidadOpciones}
              placeholder="Toda complejidad"
              emptyLabel="Toda complejidad"
              searchPlaceholder="Buscar…"
            />
            <FilterCombobox
              value={estatus}
              onChange={setEstatus}
              options={estatusOpciones}
              placeholder="Todo estatus"
              emptyLabel="Todo estatus"
              searchPlaceholder="Buscar…"
            />
            <FilterCombobox
              value={origen}
              onChange={setOrigen}
              options={origenOpciones}
              placeholder="Todo origen"
              emptyLabel="Todo origen"
              searchPlaceholder="Buscar…"
            />
          </div>
        </div>
      </div>

      {error ? (
        <p className="text-sm text-guinda" role="alert">
          {error}
        </p>
      ) : null}

      <Card className="overflow-x-auto">
        <table className="w-full min-w-[1100px] text-left text-sm">
          <thead className="border-b border-zinc-200 bg-zinc-50 text-xs uppercase text-zinc-500">
            <tr>
              <th className="w-10 px-3 py-3" />
              <th className="px-3 py-3">Folio</th>
              <th className="px-3 py-3">Fecha</th>
              <th className="px-3 py-3">Ciudadano</th>
              <th className="px-3 py-3">Lugar</th>
              <th className="px-3 py-3">Descripción</th>
              <th className="px-3 py-3">Categoría</th>
              <th className="px-3 py-3">Complejidad</th>
              <th className="px-3 py-3">Estatus</th>
              <th className="px-3 py-3">Tipo</th>
              <th className="px-3 py-3">Urgencia</th>
              <th className="px-3 py-3">Teléfono</th>
            </tr>
          </thead>
          <tbody>
            {filtradas.map((p) => {
              const activa = p.id === seleccionadaId;
              const comunitaria = p.alcance === "colectivo";
              const tel = telefonoVisibleConsulta(p);
              const descripcion = p.descripcion.trim() || "N/A";
              return (
                <tr
                  key={p.id}
                  onClick={() => setSeleccionadaId(p.id)}
                  className={`cursor-pointer border-b border-zinc-100 ${
                    activa
                      ? "bg-guinda/5 ring-1 ring-inset ring-guinda/30"
                      : "hover:bg-zinc-50"
                  }`}
                >
                  <td className="px-3 py-2">
                    <input
                      type="radio"
                      name="peticion-seleccionada"
                      checked={activa}
                      onChange={() => setSeleccionadaId(p.id)}
                      className="accent-guinda"
                      aria-label={`Seleccionar ${p.folio}`}
                    />
                  </td>
                  <td className="px-3 py-2 font-mono text-xs">{p.folio}</td>
                  <td className="px-3 py-2 text-zinc-500">
                    {p.fechaCaptura.slice(0, 10)}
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
                    {comunitaria ? (
                      <span className="ml-2 rounded-full bg-magenta/10 px-2 py-0.5 text-[10px] text-magenta">
                        COMUNITARIA
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 capitalize">{p.complejidad}</td>
                  <td className="px-3 py-2">
                    {ESTATUS_PETICION.find((e) => e.id === p.estatus)?.nombre ??
                      p.estatus}
                  </td>
                  <td className="px-3 py-2">
                    {ETIQUETA_TIPO[p.tipo] ?? p.tipo}
                  </td>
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
                  <td className="px-3 py-2">
                    {puedeAbrirWhatsApp(p) ? (
                      <BotonWhatsApp
                        peticion={p}
                        plantillas={plantillas}
                        variante="lista"
                      />
                    ) : (
                      <span
                        className={
                          tel === "Sin teléfono"
                            ? "text-zinc-400"
                            : "text-zinc-700 tabular-nums"
                        }
                      >
                        {tel}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {cargando ? (
          <p className="px-4 py-8 text-center text-sm text-zinc-500">
            Cargando…
          </p>
        ) : filtradas.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-zinc-500">
            {peticiones.length === 0
              ? "Aún no hay peticiones capturadas."
              : "No hay peticiones que coincidan."}
          </p>
        ) : null}
      </Card>

      {seleccionada ? (
        <DetallePeticion
          peticion={seleccionada}
          puedeBandeja={puedeBandeja}
          plantillas={plantillas}
          onCerrar={() => setSeleccionadaId(null)}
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
