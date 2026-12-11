"use client";

import { PanelCaso } from "@/components/resoluciones/PanelCaso";
import {
  BadgeEstatus,
  antiguedad,
  fechaCorta,
} from "@/components/resoluciones/estatus";
import { Card } from "@/components/ui";
import { buscarPeticiones, indexarPeticiones } from "@/lib/busqueda-peticion";
import { CATEGORIA_POR_ID } from "@/lib/catalogos";
import { esPendientePipeline } from "@/lib/cumplimiento";
import { nombreMunicipio } from "@/lib/lote-titulo";
import { useSession } from "@/lib/session";
import type { PeticionConsultaDto } from "@/lib/types";
import { ChevronRight, Search, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";

type Vista = "todas" | "pendientes" | "cumplidas";

const VISTAS: { id: Vista; label: string }[] = [
  { id: "todas", label: "Todas" },
  { id: "pendientes", label: "Pendientes" },
  { id: "cumplidas", label: "Cumplidas" },
];

/** Cuántas filas se pintan; con más, se pide afinar la búsqueda. */
const MAX_FILAS = 60;

function enVista(p: PeticionConsultaDto, vista: Vista) {
  if (vista === "pendientes") return esPendientePipeline(p);
  if (vista === "cumplidas") return p.estatus === "cumplida";
  return true;
}

function ResolucionesContent() {
  const searchParams = useSearchParams();
  const { rol } = useSession();
  const folioInicial = searchParams.get("folio")?.trim() ?? "";
  const [peticiones, setPeticiones] = useState<PeticionConsultaDto[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [busqueda, setBusqueda] = useState(
    () => folioInicial || (searchParams.get("q") ?? ""),
  );
  const [vista, setVista] = useState<Vista>("todas");
  const [abiertaId, setAbiertaId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const cargar = useCallback(async () => {
    try {
      const res = await fetch("/api/peticiones");
      const data = (await res.json()) as PeticionConsultaDto[] | { error?: string };
      if (!res.ok || !Array.isArray(data)) {
        setError(
          !Array.isArray(data) && data.error
            ? data.error
            : "No se pudieron cargar los casos",
        );
        return;
      }
      setError("");
      setPeticiones(data);
      // Desde Consulta (?folio=...): abre el caso directo.
      if (folioInicial) {
        const caso = data.find(
          (p) => p.folio.toLowerCase() === folioInicial.toLowerCase(),
        );
        if (caso) setAbiertaId(caso.id);
      }
    } catch {
      setError("No se pudieron cargar los casos");
    } finally {
      setCargando(false);
    }
  }, [folioInicial]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  const indice = useMemo(() => indexarPeticiones(peticiones), [peticiones]);
  const coincidencias = useMemo(
    () => buscarPeticiones(indice, busqueda),
    [indice, busqueda],
  );

  const conteo = useMemo(() => {
    const c: Record<Vista, number> = {
      todas: 0,
      pendientes: 0,
      cumplidas: 0,
    };
    for (const p of coincidencias) {
      for (const v of VISTAS) if (enVista(p, v.id)) c[v.id] += 1;
    }
    return c;
  }, [coincidencias]);

  const lista = useMemo(() => {
    const filtradas = coincidencias.filter((p) => enVista(p, vista));
    // Pendientes: las más viejas primero (las que más urge atender).
    if (vista === "pendientes") {
      return [...filtradas].sort((a, b) =>
        a.fechaCaptura.localeCompare(b.fechaCaptura),
      );
    }
    return filtradas;
  }, [coincidencias, vista]);

  const visibles = lista.slice(0, MAX_FILAS);
  const abierta = peticiones.find((p) => p.id === abiertaId) ?? null;
  const hayBusqueda = busqueda.trim() !== "";

  const actualizar = useCallback((p: PeticionConsultaDto) => {
    setPeticiones((prev) => prev.map((x) => (x.id === p.id ? p : x)));
  }, []);

  return (
    <div className="space-y-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.15em] text-guinda">
          Atención ciudadana
        </p>
        <h1 className="text-3xl font-semibold tracking-tight text-zinc-900">
          Resoluciones
        </h1>
        <p className="mt-1 text-sm text-zinc-500">
          Busca un caso por folio o nombre para ver cómo va, marcarlo como
          cumplido y subir su evidencia.
        </p>
      </div>

      <div className="relative max-w-2xl">
        <Search
          size={18}
          className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400"
          aria-hidden
        />
        <input
          ref={inputRef}
          autoFocus
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          placeholder="Folio, nombre, teléfono o lo que pidió…"
          aria-label="Buscar caso"
          className="w-full rounded-2xl border border-zinc-200 bg-white py-3.5 pl-11 pr-11 text-base text-zinc-900 shadow-[0_2px_8px_-4px_rgba(28,10,18,0.12)] outline-none ring-magenta/30 transition-shadow focus:ring-2"
        />
        {hayBusqueda ? (
          <button
            type="button"
            onClick={() => {
              setBusqueda("");
              inputRef.current?.focus();
            }}
            className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700"
            aria-label="Limpiar búsqueda"
          >
            <X size={16} />
          </button>
        ) : null}
      </div>

      <div
        className="inline-flex flex-wrap gap-0.5 rounded-full border border-zinc-200 bg-white p-1"
        role="tablist"
        aria-label="Estado de los casos"
      >
        {VISTAS.map((v) => {
          const activa = vista === v.id;
          return (
            <button
              key={v.id}
              type="button"
              role="tab"
              aria-selected={activa}
              onClick={() => setVista(v.id)}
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

      {error ? (
        <p className="text-sm text-guinda" role="alert">
          {error}
        </p>
      ) : null}

      <Card className="overflow-hidden">
        {cargando ? (
          <p className="px-4 py-10 text-center text-sm text-zinc-500">Cargando…</p>
        ) : visibles.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-zinc-500">
            {hayBusqueda
              ? `No encontramos casos con “${busqueda.trim()}”. Revisa el folio o busca solo por apellido.`
              : "No hay casos en esta pestaña."}
          </p>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {visibles.map((p) => {
              const categoria = CATEGORIA_POR_ID[p.categoriaId]?.nombre ?? "";
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => setAbiertaId(p.id)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-zinc-50"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs text-guinda">{p.folio}</span>
                        <BadgeEstatus estatus={p.estatus} />
                      </div>
                      <p className="mt-0.5 truncate text-sm font-medium text-zinc-900">
                        {p.ciudadanoNombre}
                      </p>
                      <p className="truncate text-xs text-zinc-500">
                        {nombreMunicipio(p.cveMun)}
                        {categoria ? ` · ${categoria}` : ""}
                        {p.descripcion.trim() ? ` · ${p.descripcion.trim()}` : ""}
                      </p>
                    </div>
                    <div className="hidden shrink-0 text-right sm:block">
                      <p className="text-xs text-zinc-500">
                        {p.estatus === "cumplida" && p.fechaCumplimiento
                          ? `Cumplida ${fechaCorta(p.fechaCumplimiento)}`
                          : `Recibida ${fechaCorta(p.fechaCaptura)}`}
                      </p>
                      <p className="text-[11px] text-zinc-400">
                        {esPendientePipeline(p)
                          ? `Abierta ${antiguedad(p.fechaCaptura)}`
                          : antiguedad(p.fechaCaptura)}
                      </p>
                    </div>
                    <ChevronRight size={16} className="shrink-0 text-zinc-300" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {lista.length > MAX_FILAS ? (
          <p className="border-t border-zinc-100 px-4 py-3 text-center text-xs text-zinc-500">
            Mostrando {MAX_FILAS} de {lista.length}. Escribe folio o nombre para
            afinar.
          </p>
        ) : null}
      </Card>

      {abierta ? (
        <PanelCaso
          key={abierta.id}
          peticion={abierta}
          onCerrar={() => setAbiertaId(null)}
          onActualizada={actualizar}
          puedeReclasificar={rol === "operador" || rol === "admin"}
        />
      ) : null}
    </div>
  );
}

export default function ResolucionesPage() {
  return (
    <Suspense fallback={null}>
      <ResolucionesContent />
    </Suspense>
  );
}
