import { relations } from "drizzle-orm";
import type { InferInsertModel, InferSelectModel } from "drizzle-orm";
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  displayName: text("display_name"),
  passwordHash: text("password_hash").notNull(),
  role: text("role", {
    enum: ["territorio", "cuantiva", "operador", "candidata", "admin"],
  })
    .notNull()
    .default("territorio"),
  /** Soft delete: inactivo no entra, pero su historial se conserva. */
  activo: boolean("activo").notNull().default(true),
  inactivadoEn: timestamp("inactivado_en"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const lotes = pgTable(
  "lotes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    fechaEntrega: text("fecha_entrega").notNull(),
    eventoOrigen: text("evento_origen").notNull(),
    cveMun: text("cve_mun").notNull(),
    notas: text("notas"),
    // Ubicación GPS del dispositivo al cerrar el lote en la app móvil (opcional).
    latitud: doublePrecision("latitud"),
    longitud: doublePrecision("longitud"),
    precisionGpsM: doublePrecision("precision_gps_m"),
    estatus: text("estatus", { enum: ["abierto", "cerrado"] })
      .notNull()
      .default("cerrado"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [index("lotes_user_id_idx").on(table.userId)],
);

export const loteDocumentos = pgTable(
  "lote_documentos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    loteId: uuid("lote_id")
      .notNull()
      .references(() => lotes.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    nombreArchivo: text("nombre_archivo").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    storageKey: text("storage_key").notNull(),
    estatus: text("estatus", { enum: ["pendiente", "capturado"] })
      .notNull()
      .default("pendiente"),
    peticionId: uuid("peticion_id"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("lote_documentos_lote_id_idx").on(table.loteId),
    index("lote_documentos_user_id_idx").on(table.userId),
    index("lote_documentos_storage_key_idx").on(table.storageKey),
    uniqueIndex("lote_documentos_peticion_id_uidx").on(table.peticionId),
  ],
);

export const peticiones = pgTable(
  "peticiones",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    folio: text("folio").notNull().unique(),
    documentoId: uuid("documento_id")
      .notNull()
      .unique()
      .references(() => loteDocumentos.id, { onDelete: "cascade" }),
    capturadoPor: uuid("capturado_por")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    ciudadanoNombre: text("ciudadano_nombre").notNull(),
    ciudadanoDomicilio: text("ciudadano_domicilio").notNull().default(""),
    ciudadanoTelefono: text("ciudadano_telefono"),
    identidadHash: text("identidad_hash").notNull().default(""),
    remitenteNombre: text("remitente_nombre"),
    remitenteTelefono: text("remitente_telefono"),
    remitenteRelacion: text("remitente_relacion", {
      enum: [
        "mismo",
        "familiar",
        "vecino",
        "representante",
        "promotor",
        "no_especificada",
        "grupo",
      ],
    }),
    descripcion: text("descripcion").notNull(),
    transcripcion: text("transcripcion").notNull(),
    categoriaId: text("categoria_id").notNull(),
    subcategorias: jsonb("subcategorias").$type<string[]>().notNull(),
    tipo: text("tipo", {
      enum: [
        "queja",
        "peticion",
        "propuesta",
        "requerimiento",
        "reconocimiento",
      ],
    }).notNull(),
    urgencia: text("urgencia", { enum: ["alta", "media", "baja"] }).notNull(),
    alcance: text("alcance", {
      enum: ["individual", "familiar", "colectivo"],
    }).notNull(),
    complejidad: text("complejidad", {
      enum: ["simple", "media", "estructural"],
    })
      .notNull()
      .default("media"),
    firmantes: integer("firmantes"),
    cveMun: text("cve_mun").notNull(),
    coloniaId: text("colonia_id"),
    lat: text("lat"),
    lng: text("lng"),
    distritoLocal: text("distrito_local"),
    distritoFederal: text("distrito_federal"),
    metodoUbicacion: text("metodo_ubicacion", {
      enum: ["inegi", "google", "mapa"],
    }),
    localidadInegi: text("localidad_inegi"),
    ubicacionLabel: text("ubicacion_label"),
    eventoOrigen: text("evento_origen").notNull(),
    fechaEntrega: text("fecha_entrega").notNull(),
    fechaCaptura: timestamp("fecha_captura").defaultNow().notNull(),
    origenCaptura: text("origen_captura", {
      enum: ["escaneado_territorio", "whatsapp_ciudadano", "portal_ciudadano"],
    })
      .notNull()
      .default("escaneado_territorio"),
    escenarioAcuse: text("escenario_acuse", {
      enum: ["A", "B", "C", "D"],
    })
      .notNull()
      .default("D"),
    estatus: text("estatus", {
      enum: [
        "recibida",
        "en_gestion",
        "cumplida",
        "no_procede",
        "compromiso_gobierno",
        "archivada",
      ],
    })
      .notNull()
      .default("recibida"),
    marcaDuplicado: boolean("marca_duplicado").notNull().default(false),
    fechaCumplimiento: text("fecha_cumplimiento"),
    descripcionCumplimiento: text("descripcion_cumplimiento"),
    evidenciaUrls: jsonb("evidencia_urls").$type<string[]>(),
    cerradoPor: uuid("cerrado_por").references(() => users.id, {
      onDelete: "set null",
    }),
    /** Texto libre: persona, área o dependencia que resolvió en campo. */
    resueltoPor: text("resuelto_por"),
    motivoNoProcede: text("motivo_no_procede"),
    costoEstimado: text("costo_estimado"),
    responsableAsignado: text("responsable_asignado"),
    nivelGobierno: text("nivel_gobierno", {
      enum: ["municipal", "estatal", "federal"],
    }),
    fechaCompromiso: text("fecha_compromiso"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    index("peticiones_documento_id_idx").on(table.documentoId),
    index("peticiones_capturado_por_idx").on(table.capturadoPor),
    index("peticiones_distrito_local_idx").on(table.distritoLocal),
    index("peticiones_distrito_federal_idx").on(table.distritoFederal),
    index("peticiones_identidad_hash_idx").on(table.identidadHash),
    index("peticiones_estatus_idx").on(table.estatus),
    index("peticiones_complejidad_idx").on(table.complejidad),
  ],
);

export const solicitudesPublicas = pgTable(
  "solicitudes_publicas",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    esGrupo: boolean("es_grupo").notNull().default(false),
    nombre: text("nombre").notNull(),
    telefono: text("telefono"),
    cveMun: text("cve_mun").notNull(),
    colonia: text("colonia"),
    nombreRegistra: text("nombre_registra"),
    familiasBeneficiadas: integer("familias_beneficiadas"),
    descripcion: text("descripcion").notNull(),
    fotoStorageKey: text("foto_storage_key"),
    fotoNombre: text("foto_nombre"),
    fotoMime: text("foto_mime"),
    estatus: text("estatus", {
      enum: ["pendiente", "aceptada", "descartada"],
    })
      .notNull()
      .default("pendiente"),
    motivoDescarte: text("motivo_descarte", {
      enum: [
        "spam",
        "duplicada",
        "fuera_de_alcance",
        "fuera_de_zona",
        "incompleta",
        "otro",
      ],
    }),
    motivoDescarteDetalle: text("motivo_descarte_detalle"),
    peticionId: uuid("peticion_id").references(() => peticiones.id, {
      onDelete: "set null",
    }),
    revisadoPor: uuid("revisado_por").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    index("solicitudes_publicas_estatus_idx").on(table.estatus),
    index("solicitudes_publicas_peticion_id_idx").on(table.peticionId),
  ],
);

export const eventos = pgTable(
  "eventos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    nombre: text("nombre").notNull(),
    fecha: text("fecha"),
    cveMun: text("cve_mun"),
    lugar: text("lugar"),
    activo: boolean("activo").notNull().default(true),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("eventos_nombre_uidx").on(table.nombre),
    index("eventos_activo_idx").on(table.activo),
  ],
);

export const configApp = pgTable("config_app", {
  clave: text("clave").primaryKey(),
  valor: jsonb("valor").$type<unknown>().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  updatedBy: uuid("updated_by").references(() => users.id, {
    onDelete: "set null",
  }),
});

export const auditoria = pgTable(
  "auditoria",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    actorId: uuid("actor_id").references(() => users.id, {
      onDelete: "set null",
    }),
    actorEmail: text("actor_email"),
    actorNombre: text("actor_nombre"),
    accion: text("accion").notNull(),
    entidad: text("entidad").notNull(),
    entidadId: text("entidad_id"),
    folio: text("folio"),
    detalle: text("detalle").notNull(),
    antes: jsonb("antes").$type<unknown>(),
    despues: jsonb("despues").$type<unknown>(),
  },
  (table) => [
    index("auditoria_created_at_idx").on(table.createdAt),
    index("auditoria_actor_id_idx").on(table.actorId),
    index("auditoria_accion_idx").on(table.accion),
    index("auditoria_folio_idx").on(table.folio),
  ],
);

/**
 * Transcripción automática (Claude).
 * Un envío = un batch de Anthropic (transcripción) o una tanda de llamadas
 * normales (clasificación).
 */
export const transcripcionEnvios = pgTable(
  "transcripcion_envios",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    etapa: text("etapa", { enum: ["clasificacion", "transcripcion"] }).notNull(),
    /**
     * batch: Message Batches API (transcripción). sincrono: tanda de llamadas
     * normales a /v1/messages (clasificación con Haiku), sin batchId.
     */
    modo: text("modo", { enum: ["batch", "sincrono"] }).notNull().default("batch"),
    modelo: text("modelo").notNull(),
    /** Id del batch en Anthropic (msgbatch_...). Null mientras se prepara. */
    batchId: text("batch_id"),
    /**
     * revision: no se puede confirmar si el batch se creó (red, tiempo
     * agotado, 408, 5xx o caída a medio envío) o Anthropic respondió 404. Nunca
     * se reenvía ni se asocia solo: un administrador decide si reenviar
     * (posible costo doble) o pasar a captura manual.
     */
    estatus: text("estatus", {
      enum: ["preparando", "en_proceso", "revision", "conciliado", "fallido"],
    })
      .notNull()
      .default("preparando"),
    solicitudes: integer("solicitudes").notNull().default(0),
    exitosas: integer("exitosas").notNull().default(0),
    fallidas: integer("fallidas").notNull().default(0),
    creadoPor: uuid("creado_por").references(() => users.id, {
      onDelete: "set null",
    }),
    error: text("error"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
    terminadoEn: timestamp("terminado_en"),
  },
  (table) => [
    uniqueIndex("transcripcion_envios_batch_id_uidx").on(table.batchId),
    index("transcripcion_envios_estatus_idx").on(table.estatus),
  ],
);

/**
 * Seguimiento y resultado de la transcripción por documento. Una fila por
 * documento (único): así un documento nunca se encola ni se envía dos veces.
 * Nunca escribe en `peticiones`: el texto se ofrece en la captura para
 * revisión humana.
 */
export const transcripcionesDocumento = pgTable(
  "transcripciones_documento",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentoId: uuid("documento_id")
      .notNull()
      .references(() => loteDocumentos.id, { onDelete: "cascade" }),
    estado: text("estado", {
      enum: [
        "en_cola",
        "clasificando",
        "por_transcribir",
        "transcribiendo",
        "lista",
        "manual",
        "error",
        "omitida",
      ],
    })
      .notNull()
      .default("en_cola"),
    origen: text("origen", { enum: ["inicial", "automatico"] })
      .notNull()
      .default("inicial"),
    tipoDocumento: text("tipo_documento", {
      enum: ["impreso", "manuscrito", "mixto"],
    }),
    modeloTranscripcion: text("modelo_transcripcion"),
    envioClasificacionId: uuid("envio_clasificacion_id").references(
      () => transcripcionEnvios.id,
      { onDelete: "set null" },
    ),
    envioTranscripcionId: uuid("envio_transcripcion_id").references(
      () => transcripcionEnvios.id,
      { onDelete: "set null" },
    ),
    intentos: integer("intentos").notNull().default(0),
    confianza: text("confianza", { enum: ["alta", "media", "baja"] }),
    /** Texto literal leído del documento. */
    texto: text("texto"),
    /** Campos sugeridos y dudas, tal como los devolvió el modelo. */
    resultado: jsonb("resultado").$type<unknown>(),
    motivoManual: text("motivo_manual"),
    ultimoError: text("ultimo_error"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
    terminadoEn: timestamp("terminado_en"),
  },
  (table) => [
    uniqueIndex("transcripciones_documento_documento_id_uidx").on(
      table.documentoId,
    ),
    index("transcripciones_documento_estado_idx").on(table.estado),
    index("transcripciones_documento_envio_clas_idx").on(
      table.envioClasificacionId,
    ),
    index("transcripciones_documento_envio_trans_idx").on(
      table.envioTranscripcionId,
    ),
  ],
);

export const usersRelations = relations(users, ({ many }) => ({
  lotes: many(lotes),
  loteDocumentos: many(loteDocumentos),
  peticiones: many(peticiones),
}));

export const lotesRelations = relations(lotes, ({ one, many }) => ({
  user: one(users, { fields: [lotes.userId], references: [users.id] }),
  documentos: many(loteDocumentos),
}));

export const loteDocumentosRelations = relations(
  loteDocumentos,
  ({ one }) => ({
    lote: one(lotes, {
      fields: [loteDocumentos.loteId],
      references: [lotes.id],
    }),
    user: one(users, {
      fields: [loteDocumentos.userId],
      references: [users.id],
    }),
    peticion: one(peticiones, {
      fields: [loteDocumentos.peticionId],
      references: [peticiones.id],
    }),
  }),
);

export const peticionesRelations = relations(peticiones, ({ one }) => ({
  documento: one(loteDocumentos, {
    fields: [peticiones.documentoId],
    references: [loteDocumentos.id],
  }),
  capturista: one(users, {
    fields: [peticiones.capturadoPor],
    references: [users.id],
  }),
}));

export type User = InferSelectModel<typeof users>;
export type NewUser = InferInsertModel<typeof users>;
export type Lote = InferSelectModel<typeof lotes>;
export type NewLote = InferInsertModel<typeof lotes>;
export type LoteDocumento = InferSelectModel<typeof loteDocumentos>;
export type NewLoteDocumento = InferInsertModel<typeof loteDocumentos>;
export type PeticionRow = InferSelectModel<typeof peticiones>;
export type NewPeticion = InferInsertModel<typeof peticiones>;
export type EventoRow = InferSelectModel<typeof eventos>;
export type AuditoriaRow = InferSelectModel<typeof auditoria>;
export type TranscripcionEnvioRow = InferSelectModel<typeof transcripcionEnvios>;
export type TranscripcionDocumentoRow = InferSelectModel<
  typeof transcripcionesDocumento
>;
