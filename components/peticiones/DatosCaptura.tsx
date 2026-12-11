"use client";

import { ModalDocumento } from "@/components/cuantiva/ModalDocumento";
import { esImagenPreview } from "@/components/cuantiva/DocumentoPreview";
import { BotonWhatsApp } from "@/components/peticiones/ModalWhatsApp";
import {
  ALCANCES,
  CATEGORIA_POR_ID,
  COLONIA_POR_ID,
  COMPLEJIDADES,
  ESCENARIOS_ACUSE,
  ORIGENES_CAPTURA,
  RELACIONES_REMITENTE,
  TIPOS_PETICION,
  URGENCIAS,
} from "@/lib/catalogos";
import { fechaCorta } from "@/lib/fechas-caso";
import { nombreZona } from "@/lib/geo";
import { nombreMunicipio } from "@/lib/lote-titulo";
import type { PlantillasConfig } from "@/lib/plantillas-default";
import type { LoteDocumentoDto, PeticionConsultaDto } from "@/lib/types";
import { telefonoVisibleConsulta } from "@/lib/whatsapp-acuse";
import { FileText, Maximize2 } from "lucide-react";
import { useState } from "react";

function etiqueta<T extends string>(
  lista: readonly { id: T; nombre: string }[],
  id: T,
) {
  return lista.find((x) => x.id === id)?.nombre ?? id;
}

function etiquetaEvento(valor: string) {
  const nombre = valor.trim();
  if (!nombre || nombre.toLowerCase() === "no aplica") return "Sin evento";
  return nombre;
}

function etiquetaColonia(coloniaId: string | null) {
  if (!coloniaId?.trim()) return "N/A";
  return COLONIA_POR_ID[coloniaId]?.nombre ?? "N/A";
}

function Dato({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wide text-zinc-400">{label}</p>
      <p className="mt-0.5 text-sm text-zinc-800">{value}</p>
    </div>
  );
}

function asLoteDocumento(p: PeticionConsultaDto): LoteDocumentoDto {
  return {
    id: p.documento.id,
    loteId: p.loteId,
    nombreArchivo: p.documento.nombreArchivo,
    mimeType: p.documento.mimeType,
    sizeBytes: p.documento.sizeBytes,
    estatus: p.documento.estatus,
    url: p.documento.url,
    peticionId: p.id,
    folio: p.folio,
    peticion: null,
  };
}

/**
 * Todo lo capturado de una petición: documento escaneado, transcripción y
 * campos. Pestaña "Datos de captura" del panel de Peticiones.
 */
export function DatosCaptura({
  peticion,
  plantillas,
  onAmpliadoChange,
}: {
  peticion: PeticionConsultaDto;
  plantillas: PlantillasConfig;
  /** Avisa al panel para que Escape cierre primero el documento ampliado. */
  onAmpliadoChange?: (ampliado: boolean) => void;
}) {
  const [ampliado, setAmpliado] = useState(false);
  const telefono = telefonoVisibleConsulta(peticion);
  const capturista = peticion.capturistaNombre?.trim() || peticion.capturistaEmail;
  const subidaPor = peticion.subidaPorNombre?.trim() || peticion.subidaPorEmail || "—";

  function cambiarAmpliado(valor: boolean) {
    setAmpliado(valor);
    onAmpliadoChange?.(valor);
  }

  return (
    <div className="space-y-4">
      <button
        type="button"
        onClick={() => cambiarAmpliado(true)}
        className="group relative block w-full cursor-zoom-in overflow-hidden rounded-xl bg-zinc-50 text-left"
        aria-label="Ver documento en pantalla completa"
      >
        {esImagenPreview(peticion.documento.mimeType) ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={peticion.documento.url}
            alt={`Documento ${peticion.folio}`}
            className="mx-auto max-h-56 w-full object-contain"
          />
        ) : (
          <div className="flex h-40 w-full flex-col items-center justify-center text-zinc-400">
            <FileText size={22} />
            <span className="mt-1 text-[10px] uppercase tracking-wide">
              {peticion.documento.mimeType === "application/pdf" ? "PDF" : "Archivo"}
            </span>
          </div>
        )}
        <span className="pointer-events-none absolute bottom-3 right-3 inline-flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1.5 text-xs font-medium text-guinda shadow-[0_2px_8px_-4px_rgba(28,10,18,0.12)]">
          <Maximize2 size={14} />
          Pantalla completa
        </span>
      </button>

      <div className="rounded-xl border border-zinc-100 bg-zinc-50 px-3 py-3">
        <p className="text-[11px] uppercase tracking-wide text-zinc-400">Transcripción</p>
        {peticion.transcripcion ? (
          <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-zinc-700">
            {peticion.transcripcion}
          </p>
        ) : (
          <p className="mt-1 text-sm text-zinc-400">Sin transcripción.</p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Dato
          label={
            peticion.remitenteRelacion === "grupo" ? "Comité, colonia o grupo" : "Ciudadano"
          }
          value={peticion.ciudadanoNombre}
        />
        <div>
          <p className="text-[11px] uppercase tracking-wide text-zinc-400">Teléfono</p>
          <div className="mt-0.5 flex items-center gap-1.5">
            <p
              className={`text-sm ${
                telefono === "Sin teléfono" ? "text-zinc-400" : "text-zinc-800"
              }`}
            >
              {telefono}
            </p>
            <BotonWhatsApp peticion={peticion} plantillas={plantillas} />
          </div>
        </div>
        <Dato label="Domicilio" value={peticion.ciudadanoDomicilio || "—"} />
        <Dato label="Municipio" value={nombreMunicipio(peticion.cveMun)} />
        <Dato
          label="Distrito local"
          value={peticion.distritoLocal ? nombreZona(peticion.distritoLocal, "local") : "—"}
        />
        <Dato
          label="Distrito federal"
          value={
            peticion.distritoFederal ? nombreZona(peticion.distritoFederal, "federal") : "—"
          }
        />
        <Dato
          label="Ubicación"
          value={
            peticion.lat && peticion.lng
              ? `${Number(peticion.lat).toFixed(5)}, ${Number(peticion.lng).toFixed(5)}`
              : "Sin punto"
          }
        />
        <Dato
          label="Origen del punto"
          value={
            peticion.ubicacionLabel ||
            (peticion.metodoUbicacion === "inegi"
              ? "Localidad INEGI"
              : peticion.metodoUbicacion === "google"
                ? "Google Maps"
                : peticion.metodoUbicacion === "mapa"
                  ? "Pin en el mapa"
                  : "—")
          }
        />
        <Dato label="Colonia" value={etiquetaColonia(peticion.coloniaId)} />
        <Dato
          label="Categoría"
          value={CATEGORIA_POR_ID[peticion.categoriaId]?.nombre ?? peticion.categoriaId}
        />
        <Dato label="Subcategoría" value={peticion.subcategorias.join(", ") || "—"} />
        <Dato label="Tipo" value={etiqueta(TIPOS_PETICION, peticion.tipo)} />
        <Dato label="Urgencia" value={etiqueta(URGENCIAS, peticion.urgencia)} />
        <Dato label="Alcance" value={etiqueta(ALCANCES, peticion.alcance)} />
        <Dato label="Complejidad" value={etiqueta(COMPLEJIDADES, peticion.complejidad)} />
        <Dato
          label="Firmantes"
          value={
            peticion.remitenteRelacion === "grupo" || peticion.alcance !== "colectivo"
              ? "—"
              : String(peticion.firmantes ?? 1)
          }
        />
        <Dato
          label="Remitente"
          value={
            peticion.remitenteRelacion === "grupo"
              ? "La comunidad o el grupo"
              : peticion.remitenteRelacion && peticion.remitenteRelacion !== "mismo"
                ? `${etiqueta(RELACIONES_REMITENTE, peticion.remitenteRelacion)}${
                    peticion.remitenteNombre ? ` · ${peticion.remitenteNombre}` : ""
                  }`
                : "El peticionario"
          }
        />
        <Dato label="WhatsApp remitente" value={peticion.remitenteTelefono || "—"} />
        <Dato
          label="Escenario acuse"
          value={etiqueta(ESCENARIOS_ACUSE, peticion.escenarioAcuse)}
        />
        <Dato label="Origen" value={etiqueta(ORIGENES_CAPTURA, peticion.origenCaptura)} />
        <Dato label="Entrega" value={fechaCorta(peticion.fechaEntrega)} />
        <Dato label="Captura" value={fechaCorta(peticion.fechaCaptura)} />
        <Dato label="Evento" value={etiquetaEvento(peticion.eventoOrigen)} />
        <Dato label="Archivo" value={peticion.documento.nombreArchivo} />
        <Dato label="Capturista" value={capturista} />
        <Dato label="Subida por Territorio" value={subidaPor} />
        <Dato
          label="Documento"
          value={peticion.documento.estatus === "capturado" ? "Capturado" : "Pendiente"}
        />
      </div>

      {ampliado ? (
        <ModalDocumento
          doc={asLoteDocumento(peticion)}
          onCerrar={() => cambiarAmpliado(false)}
        />
      ) : null}
    </div>
  );
}
