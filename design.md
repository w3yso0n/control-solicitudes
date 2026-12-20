# Design — control-solicitudes

Fuente de verdad visual de la web. Cualquier decisión de UI (componente existente, pantalla nueva o patrón inédito) se consulta aquí **antes** de maquetar o inventar estilos. Si el patrón no está, se implementa alineado a los que sí existen y se documenta en este archivo.

Tokens y recetas de código: `app/globals.css`, `components/ui.tsx`, skill `.cursor/skills/diseno-plataforma/`. Este archivo manda en **intención y comportamiento**.

---

## Tipografía de títulos

Los `<h1>` / títulos de página usan Inter (`font-sans`), `font-semibold` (no `font-bold`) y `tracking-tight`. No usar `font-display` (Fraunces) en títulos de contenido: quedó para identidad de marca.

---

## Motion: hover, overlays y elementos que desaparecen

Toda la plataforma debe sentirse **smooth**. Referencia: scrollbar overlay del sidebar (`AppShell` + `.sidebar-nav-thumb` en `app/globals.css`). Chrome discreto, aparece cuando hace falta, se esconde sin corte seco.

Aplicar a tooltips, dropdowns, paneles, chips temporales, iconos de acción, scrollbars, hints, overlays y cualquier UI que entre/salga por hover, scroll o timeout.

### Tiempos

- **Aparecer**: `120ms` `ease-out` (`duration-150` en Tailwind).
- **Desaparecer**: `450ms` `ease-out` (`duration-300`–`duration-500`). Ease-out obligatorio al hide.
- No `linear`, no bounce genérico, no `spring` exagerado, no Framer Motion. Excepción: el aviso de éxito (`AvisoExito`) sí usa rebote y trazo de palomita al entrar.

### Comportamiento

- En reposo el chrome extra no se ve. El layout no salta: overlay o espacio estable.
- Hover o interacción lo revelan. Al salir: fade-out ease-out. No `display: none` inmediato ni quitar `width` de golpe.
- Si el nativo no anima (`::-webkit-scrollbar`), overlay propio (`opacity` + `transition`) como el thumb del sidebar.
- Filas, botones y links: `transition-colors` corto. Menús y modales: fade al abrir/cerrar; el hide sigue ease-out.

```css
/* hide */
transition: opacity 0.45s ease-out;
/* show */
transition: opacity 0.12s ease-out;
```

---

## Componentes

Agregar aquí un apartado por componente (existente o nuevo): cuándo usarlo, anatomía, estados (hover, focus, disabled, vacío), motion y qué no hacer.

### Aviso de éxito (tipo confirmación)

Después de una acción que sí persistió (guardar captura, actualizar folio). No SweetAlert ni toasts de librería.

- Overlay `bg-tinta/45 backdrop-blur-[2px]`, Card centrada `max-w-sm`, ícono check en círculo `bg-emerald-100 text-emerald-700`.
- Título `text-sm font-semibold`, cuerpo `text-sm text-zinc-600`. Botón primary “Listo”. Escape, clic en overlay o auto-cierre ~3.2s.
- Motion (excepción al “no bounce” global, solo este aviso): la card entra con rebote `~620ms` (`aviso-exito-bounce`: scale 0.68 → 1.08 → 0.96 → 1). El círculo del ícono hace pop con overshoot. El anillo y la palomita se dibujan (`stroke-dashoffset`). Sale `450ms ease-out` (scale 0.92 + fade), no rebote al cerrar. Respetar `prefers-reduced-motion` (sin animación).
- Copy distinto para alta vs edición. Implementación: `components/AvisoExito.tsx` + keyframes en `app/globals.css`.
- Tras captura (alta o guardar cambios), al cerrar el aviso se navega a Peticiones (`/peticiones`). La salida del overlay (450ms) termina antes del cambio de ruta.

### Select / combobox

Canon: el combobox de **Municipio del evento** en Captura de lotes (`MunicipioSelect`). En filtros de listado: `FilterCombobox` (misma anatomía). No usar `<select>` nativo ni el `Select` de `components/ui.tsx` en pantallas nuevas.

**Anatomía**

- En formularios, envolver con `Field` + label uppercase zinc-500.
- Trigger: botón `rounded-2xl`, borde `zinc-200`, hover `zinc-300`, abierto `border-guinda/40 ring-2 ring-magenta/30`. Valor `font-medium text-zinc-900` + meta `text-zinc-400`. Placeholder `text-zinc-400`. ChevronDown 16px, `rotate-180` al abrir.
- Panel `mt-2 rounded-2xl`, sombra de dropdown, buscador interno (`Search` 14px + input sin borde) y lista `max-h-56`.
- Opción activa `bg-guinda/8 text-guinda`; hover `hover:bg-zinc-50`. Cerrar con Escape y clic fuera.
- Motion del panel: aparece `120ms ease-out`, desaparece `450ms ease-out` (opacity). Lista interna: overlay de scrollbar como el sidebar si hace falta.

**Estados:** cerrado / abierto / con valor / vacío “Sin coincidencias”. En filtros, primera opción “Todos…” con `emptyLabel`.

**Qué no hacer:** `<select>`, el `Select` de `ui.tsx`, paneles sin buscador si el catálogo es largo, saltos de layout al abrir.

Si una opción es **Otro (especificar)** (detectada por el texto, no por un id especial), debajo del combobox aparece un `Input` con `Field`. Al guardar se persiste el texto libre, nunca la etiqueta “Otro (especificar)”. En edición, un valor fuera del catálogo abre el combobox en Otro y precarga el input. Componente: `CampoConEspecificar`. Hoy aplica a subcategorías de captura; reutilizarlo en cualquier combobox con esa opción.

Referencia de código: `components/MunicipioSelect.tsx`, `components/FilterCombobox.tsx`, `components/CampoConEspecificar.tsx`. Uso: Captura de lotes (municipio), captura en Bandeja (`bandeja/[loteId]/[docId]`), filtros de Bandeja y Consulta.

### Cabecera de listado con muchos filtros

Cuando hay más de tres filtros, no van al lado del `h1`. El título ocupa su fila (eyebrow + conteo). Debajo: búsqueda a la izquierda y, en una grilla aparte, los combobox a todo el ancho (`sm:grid-cols-2` / `lg:grid-cols-5`). Referencia: Peticiones.

### Descargar Excel en Peticiones

- Botón `Button variant="secondary"` con ícono `Download` (16px) alineado a la derecha del título del listado, no junto a los filtros: exporta **todas** las peticiones, sin respetar filtros (lo aclara el `title`).
- Mientras genera: texto "Generando…" y `disabled` (`opacity-50`). Deshabilitado también mientras carga la lista o si no hay peticiones.
- El archivo lo arma el servidor (`GET /api/peticiones/exportar`, roles de consulta) y se descarga vía blob; si falla, el error se muestra en la línea de alerta del listado.

### WhatsApp desde Peticiones

Atajo a WhatsApp Web/app (`wa.me`), no Twilio. Icono SVG color `#128C7E` (no emerald). En la columna Teléfono y junto al teléfono del detalle.

- En Peticiones (lista): píldora compacta `rounded-[999px]`, degradado `135deg` `#25D366` → `#128C7E`, texto blanco 13px/500 con el teléfono y el ícono al final, padding `6px 14px`, sombra `0 3px 8px rgba(18,140,126,0.3)`. Si el escenario es D o no hay número, se muestra el texto “Sin teléfono” sin botón.
- En el detalle: botón circular `h-8 w-8`, hover `bg-[#128C7E]/10`.
- Modal `z-[60]` en portal a `document.body` (no vive dentro de la fila de la tabla: si no, el clic del combobox abre el detalle). Overlay tinta, Card `max-w-lg`, combobox de plantilla A/B/C (canon FilterCombobox). Las plantillas disponibles siguen el escenario de captura: A solo A; B permite A y B; C solo C. Si solo hay una opción, el combobox va bloqueado (como en bandeja cuando quien envía es el peticionario).
- Placeholders `{nombre}` `{folio}` `{tema}` `{remitente}` de Configuración → Acuses. El destinatario (peticionario / remitente / ambos) ya no es editable ahí: A y C son un solo textarea, B siempre son dos (peticionario y remitente), D no tiene editor porque no abre chat.

Implementación: `components/peticiones/ModalWhatsApp.tsx`, `lib/whatsapp-acuse.ts`.

### Scroll del body con modales

Los overlays (aviso de éxito, detalle, documento ampliado) bloquean el scroll con un contador (`lib/body-scroll-lock.ts`), no con `overflow: hidden` suelto. Así un modal encima de otro no deja el `body` trabado. Al cambiar de ruta, `AppShell` llama `resetBodyScroll()`. Un overlay que está saliendo (fade 450ms) usa `pointer-events-none` para no comerse la rueda.

### Marcar como cumplida (un solo paso, sin decisión previa)

Cerrar una petición es **una sola acción**: "Marcar como cumplida" con su evidencia. No hay decisión "Procede / No procede" ni paso previo obligatorio ("Pasar a en gestión"): todas las peticiones se atienden, y el doble paso confundía. Referencia: `components/resoluciones/PanelCaso.tsx`, que comparten Resoluciones y Peticiones.

- El formulario aparece directo en el panel si el caso está pendiente: card con tinte emerald (`border-emerald-100 bg-emerald-50/40`), fecha + quién lo resolvió en `sm:grid-cols-2`, "Qué se hizo" y la zona de evidencia (botón punteado `border-dashed` + vista previa local).
- El botón de confirmar es emerald, `w-full`, con ícono `Check`. Deshabilitado mientras falte algo y el texto de abajo dice exactamente qué falta (no se valida al hacer clic).
- Acciones secundarias (ej. "Reclasificar complejidad", solo operador/admin) van colapsadas al fondo detrás de un disclosure discreto (`text-xs text-zinc-500` + `ChevronDown` que rota).
- Los registros viejos en "en gestión" cuentan como pendientes (se ve su badge sky en la tabla), y los viejos "no procede" solo se muestran en lectura con su motivo.

### Reportes: pantalla densa vs. documento de impresión

Referencia: `app/(app)/reportes/page.tsx`. Un reporte con muchas cifras no se resuelve con una sola vista que sirve para pantalla y para PDF — son dos layouts distintos con el mismo dato de fondo.

**En pantalla** (`print:hidden`): jerarquía en tres niveles, no una tabla plana de números.
- Hero: el KPI que manda (volumen del periodo) grande junto a su delta vs. periodo anterior, con las métricas secundarias como bloque de apoyo, no al mismo nivel visual.
- Proporciones sobre un total (cumplidas/total, intermediarios/total) van en `ArcoProporcion` (donut SVG inline), no como número suelto — el ojo necesita el contexto del total sin leer dos cifras y dividir.
- Comparativos por categoría (zona actual vs. anterior) usan `BarraComparativa`: dos barras horizontales apiladas (gruesa = actual en guinda, delgada = anterior en zinc-300) en vez de columnas de números — se escanea de un vistazo quién subió y quién bajó.
- Rankings (operadores, capturistas, distritos, temas) usan barra mini + valor a la derecha, con el color reservado por tipo de dato: guinda/brasa para volumen ciudadano, ambar para productividad de captura, emerald para cumplimiento de operadores. No mezclar el significado de un color entre secciones.
- Grid `sm:grid-cols-2` para pares de rankings relacionados, cada uno en su propia `Card` — nunca todas las secciones apiladas en una sola columna larga.

**En impresión** (`hidden print:block`, clases `print-report__*` y `print-cover__*` en `globals.css`): documento propio, no una copia de la vista de pantalla con `window.print()`. Página carta (`@page { size: letter portrait; margin: 16mm 16mm 14mm }`). Una sola familia tipográfica en todo el documento — Inter (`--font-sans`) — incluyendo los números grandes; nunca `font-display` (Fraunces) ni ninguna serif en el PDF: la jerarquía se hace con tamaño/peso, no con familia.

- **Portada** (`print-cover`, primera hoja, `break-after: page`): masthead editorial, no bloques de fondo de color. Regla: el color (guinda) vive en texto, bordes y reglas horizontales/verticales — **nunca solo en `background`**, porque el diálogo de impresión nativo trae "Gráficos en segundo plano" desactivado por defecto y cualquier fondo de color se vuelve invisible (texto blanco ilegible sobre blanco). Estructura: logo + meta de generación arriba, regla horizontal gruesa (`print-cover__rule`, 3pt guinda) como separador de marca, luego el masthead (`grid-template-columns: 1fr auto`, sin anchos fijos en `pt` que puedan desbordar y cortar el título — el título usa `overflow-wrap: break-word` y todo el ancho disponible de la columna): título del reporte grande (`font-weight: 800`, ~33pt) a la izquierda, KPI principal (volumen + delta) como número guinda gigante a la derecha con borde izquierdo delgado como separador. Debajo, `print-cover__stats` en 6 columnas separadas por hairlines verticales con una regla superior tinta. Cierra con `print-cover__highlights` (zona con más volumen / tema principal), cada uno con su propia regla guinda bajo el título de sección, y la leyenda legal al final. Todo debe caber en una sola hoja — nunca forzar `min-height`/`vh` cercano al alto de página en `@media print` (poco fiable entre navegadores y genera una hoja en blanco extra antes del cuerpo).
- **Cuerpo** (`print-report`, desde la segunda hoja): header simple (título + rango, sin repetir logo) y secciones con hairlines (`border-bottom` 0.5–1.5pt en grises zinc), sin `Card`, sin sombras, sin `rounded-2xl`. Tablas con cabecera uppercase pequeña y alineación numérica a la derecha.

`AppShell` oculta sidebar y header con `print:hidden` y quita el padding de `main` con `print:p-0` para que el documento ocupe toda la hoja.

Si se agrega una sección nueva al reporte, se agrega en los tres lugares que aplique: la versión escaneable en pantalla, el highlight de portada si es una métrica top-line, y su equivalente editorial en el bloque de impresión.

### Sidebar / scrollbar overlay

- Nativo oculto. Thumb propio, 4px, blanco semitransparente sobre guinda.
- Visible al hover del sidebar o al hacer scroll; hide con fade `450ms ease-out`.
- Implementación: `.sidebar-shell`, `.sidebar-nav-wrap`, `.sidebar-nav-scroll`, `.sidebar-nav-thumb`.

### Portal público `/solicitar`

Pantalla pública (sin sesión) para que la ciudadanía registre solicitudes. Comparte la vibra del dashboard (guinda, tarjeta blanca, etiquetas en mayúsculas) **sin parecer dashboard**: nada de sidebar ni KPIs. La especificación completa es `docs/solicitar-rediseno.md`, que manda sobre tokens, textos y medidas.

- Tipografía: **Geist** (`--font-geist`, cargada en `app/layout.tsx`), sin serif. Es la excepción a Inter: solo aplica al portal público.
- Tokens propios en `app/solicitar/solicitar.module.css` (`--brand: #6B1D30`, `--bg: #F7F4F1`, etc.). No mezclar con `bg-guinda` / `bg-hueso` de Tailwind en esta pantalla.
- Header guinda de 72px con logo blanco sin caja de fondo (`logo-wordmark.png` recortado con overflow; reemplazar por SVG cuando exista) + divisor + "Canal ciudadano". No poner avatar junto al logo.
- Formulario en una sola tarjeta, sin secciones numeradas. Inputs de 44px y radio de 10px; focus con borde `brand` + halo `rgba(107,29,48,.12)`.
- Municipio: `MunicipioSelect` (canon) con `triggerClassName` para tomar la forma del portal. No usar `<select>` nativo.
- Teléfono: solo dígitos, máximo 10; vacío o 10 dígitos. El error se muestra al enviar y se quita al volver a escribir. El backend valida lo mismo.
- Confirmación: modal propio (franja guinda, foto con palomita y línea de tiempo "¿Qué sigue?"), no `AvisoExito`. Sigue el motion global: entra en 120ms ease-out y sale en 450ms ease-out con `pointer-events-none`. Bloquea scroll con `useBodyScrollLock`. Esc, X, clic en fondo y "Entendido" cierran; "Enviar otra solicitud" limpia y cierra. Al cerrar, el foco regresa al botón de enviar.

### Revisión de solicitudes digitales `/digitales`

Bandeja de revisión de lo que llega del portal público. Especificación completa: `docs/digitales-rediseno.md`. Implementación: `app/(app)/digitales/page.tsx` + `components/digitales/` (estilos en `digitales.module.css`, mismos tokens que `/solicitar`, tipografía Geist).

- **Layout:** lista (máx. 400px, scroll propio) + panel `sticky` bajo el header de 64px. El panel tiene header y footer fijos y el cuerpo con scroll: el revisor nunca pierde los botones. No usar `overscroll-behavior: contain` en estas zonas: al llegar al final del scroll interno, la rueda debe seguir moviendo la página.
- **Tarjeta de lista:** checkbox independiente + `<button>` que abre la solicitud. Activa: borde `brand` + halo `rgba(107,29,48,.1)`. Antigüedad de 24 h o más en ámbar. En la lista el teléfono es solo el indicador "WhatsApp"; en el panel se muestra completo (`744 123 4567`), por decisión del equipo.
- **Panel:** "Lo que envió" es solo lectura (cambios por "Editar datos", modal que registra antes/después en Auditoría con acción `portal`). "Clasificación del equipo" es editable.
- **Ubicación sugerida:** se calcula en el cliente contra el catálogo INEGI del municipio (`sugerirLocalidad` en `UbicacionSugerida.tsx`: normaliza acentos y quita prefijos "Col.", "Barrio", etc.; sin coincidencia cae a la cabecera `0001`). Pendiente = borde punteado; confirmada = verde. "Cambiar" y los links abren el `UbicacionCaptura` de siempre.
- **Acción principal deshabilitada** mientras falte algo (`#E7DCD9`, `cursor: not-allowed`) y el pie dice exactamente qué falta (`aria-describedby`). No se valida al hacer clic: se previene.
- **Después de aceptar/descartar:** la solicitud sale de la lista, el panel avanza a la siguiente y aparece un toast oscuro abajo al centro (5 s). Descartar y spam ofrecen "Deshacer"; aceptar no (el folio ya se generó).
- **Selección múltiple:** barra negra que solo existe con `seleccionadas > 0`.
- **Atajos:** J/K o flechas mueven, A acepta, D abre "Descartar…", X marca el checkbox. Nunca con el foco en un campo de texto ni con un modal abierto.
- **Modales y lightbox:** overlay propio con el motion global (120ms in / 450ms out), Esc y clic en fondo cierran, `useBodyScrollLock`, el foco vuelve a quien lo abrió.
- **Parecidas:** mismo municipio, ±30 días, texto similar (Jaccard de palabras clave >= 0.3, o misma colonia con >= 0.15). Las descartadas no cuentan. Se calculan en el servidor al listar "Por revisar".

### Usuarios: activos / inactivos (soft delete)

Los usuarios no se eliminan desde la UI: se **inactivan**. Inactivar corta el acceso (login web, login móvil y cualquier sesión o token vigente, porque `getCurrentUser` revisa `users.activo`) y conserva todo su historial.

- Pestañas encima de la tabla, mismas de Digitales: contenedor pill blanco con borde, pestaña activa `bg-guinda text-white`, contador en chip (`bg-zinc-100`, o `bg-white/20` en la activa). `role="tablist"` / `role="tab"` + `aria-selected`.
- Fila activa: acción `UserX` (Inactivar), con confirmación. Fila inactiva: texto `text-zinc-400` y acción `UserCheck` (Reactivar), sin confirmación porque no es destructiva. La columna de fecha cambia a "Inactivo desde".
- Detalle: dato "Estado" y botón Inactivar (ghost guinda, confirmación inline) o Reactivar (secondary).
- Reglas: no inactivarse a uno mismo ni al último administrador activo. Los operadores inactivos no aparecen para asignar cumplimientos.

### Acceso secundario en login (tarjeta-enlace)

Para un camino alterno que debe verse pero sin competir con la acción principal (ej. "Levantar una solicitud sin cuenta" en `/login`).

- Separador "o" (línea `zinc-200` + texto 12px en mayúsculas) entre el formulario y la tarjeta.
- Tarjeta `<Link>` blanca, `rounded-2xl`, borde `zinc-200`: ícono en círculo `bg-guinda/10 text-guinda`, título `text-sm font-semibold`, ayuda `text-xs text-zinc-500` y flecha guinda a la derecha.
- Hover: borde `guinda/40`, fondo `guinda/[0.03]` y la flecha avanza 2px (`150ms ease-out`). No usar otro botón sólido guinda: el principal es "Entrar".

### Resoluciones `/resoluciones` (buscar caso + marcar cumplida)

Pantalla sencilla para Capturista, Territorio (y Admin): búsqueda primero, sin filtros. Sirve para atender a quien pregunta "¿cómo va mi queja?" y para marcar un caso como cumplido con su evidencia. Implementación: `app/(app)/resoluciones/page.tsx` + `components/resoluciones/` (`PanelCaso`, `estatus.tsx`) + `lib/busqueda-peticion.ts`.

- **Buscador grande** (`py-3.5`, ícono `Search` 18px a la izquierda, X para limpiar) con `autoFocus`. Busca por folio, nombre del ciudadano o remitente, teléfono (con 4+ dígitos), descripción, domicilio, municipio y "resuelto por". Sin acentos, y cada palabra puede estar en cualquier orden ("juan perez" encuentra "Pérez López, Juan"). El mismo buscador (`buscarPeticiones`) se usa en Peticiones, y también busca categoría, subcategoría y colonia.
- **Pestañas** Todas / Pendientes / Cumplidas, con la misma anatomía que Usuarios y contadores sobre el resultado de la búsqueda. En Pendientes se ordena de la más vieja a la más nueva.
- **Lista**: filas `divide-y` dentro de una `Card`, no una tabla: folio mono guinda + badge de estatus, nombre `font-medium`, y una línea gris con municipio · categoría · descripción. A la derecha la fecha y la antigüedad ("Abierta hace 32 días"). Máximo 60 filas, con aviso para afinar.
- **Badge de estatus** (`BadgeEstatus`): recibida zinc, en gestión sky, cumplida emerald, no procede guinda, compromiso ambar. Se usa también en la tabla de Peticiones.
- **Panel del caso** (modal `max-w-2xl`): quién es y qué pidió → **Cómo va** (una línea: "Pendiente · abierta hace N días" o "Cumplida el … · se resolvió en N días") → **Movimientos** (línea de tiempo con los registros de Auditoría de esa petición) → evidencia o formulario "Marcar como cumplida" (ver patrón arriba).
- Evidencia: varias fotos o videos con vista previa local. Al guardar se sube primero la evidencia (un archivo por petición HTTP) y después se cierra el caso: si falla la subida, el caso no se cierra a medias. Ya cumplida, se puede **agregar o quitar evidencia** desde el mismo panel. Tras guardar se muestra `AvisoExito`.
- `?folio=XXXX` abre el caso directo.

### Peticiones `/peticiones` (antes Consulta + Cumplimientos)

Una sola pantalla para ver y atender todas las peticiones. `/cumplimientos` redirige aquí (`next.config.ts`), y `?vista=sin_cumplir` se lee como Pendientes. Implementación: `app/(app)/peticiones/page.tsx`.

- Cabecera: eyebrow + `h1` "Peticiones" + conteo (total · pendientes · cumplidas) y "Descargar Excel" a la derecha. Debajo, búsqueda + 9 filtros en grilla (ver "Cabecera de listado con muchos filtros").
- Pestañas Todas / Pendientes / Cumplidas (anatomía de Usuarios, con contador). En Cumplidas, toggle secundario Lista / Fotos (pill `bg-zinc-900` activo), las fotos son el mosaico de evidencia.
- Tabla: la fila completa abre el panel. Checkbox y teléfono/WhatsApp hacen `stopPropagation`. En Pendientes: columna "Asignado", selección múltiple + barra "Asignar a…" (operador/admin) y botón "Marcar cumplida" por fila.
- Panel: `PanelCaso` con `captura` → pestañas internas "Avance" / "Datos de captura" (`components/peticiones/DatosCaptura.tsx`: escaneo ampliable, transcripción, todos los campos, WhatsApp). Pie con "Ver lote" / "Editar captura" para capturista y admin. Candidata: `soloLectura` (sin formulario, sin quitar/agregar evidencia, sin reclasificar).
- El balance y el mapa de cumplidas viven en el Dashboard, no aquí.

### Bandeja de captura: miniaturas y carga incremental

Las miniaturas son la foto original (varios MB, no hay redimensionado en servidor). Para que no se formen detrás de descargas pesadas:

- `MiniaturaImagen` (`components/cuantiva/MiniaturaImagen.tsx`): pide la imagen solo cuando está a 200px de la vista y como máximo 4 a la vez; aparece con fade `150ms ease-out` sobre fondo `bg-zinc-100`. No volver a `<img loading="lazy">` directo en listados largos.
- Los lotes se pintan por tandas de 12; un centinela agrega la siguiente al acercarse al final y queda el enlace "Mostrar más lotes (N restantes)" como respaldo. Cambiar o limpiar filtros regresa a la primera tanda. Los filtros siguen trabajando sobre la lista completa.
- `/api/uploads` responde con `Cache-Control: private, max-age=604800` + `ETag` (304): la vista previa y la captura reutilizan la imagen ya descargada.

### Transcripción automática (control de administrador y sugerencia en captura)

**Control en el encabezado de Bandeja** (`components/cuantiva/PanelTranscripcion.tsx`, solo `admin`; el servidor también lo exige):

- Trigger discreto a la derecha del título: pill blanca con borde `zinc-200`, `text-xs`, punto de estado (magenta pulsando = leyendo, guinda = hay errores, emerald = al día, zinc = sin clave) y `ChevronDown` que rota.
- Panel desplegable `rounded-2xl` `w-[23rem]`, motion global (120ms in / 450ms out, `pointer-events-none` al salir), Escape y clic fuera cierran.
- Contenido: explicación corta (Haiku clasifica al momento; Sonnet/Opus leen por lotes), barra de avance guinda, seis contadores en `grid-cols-3` (En cola, Leyendo, Listas, A mano, Con error, Omitidas), cuántos pendientes faltan y cuántos ya capturados quedan fuera.
- "Iniciar generación completa" pide confirmación inline (no modal) antes de enviar. "Actualizar avance" (secondary con `RefreshCw`) y "Reintentar errores (N)" (ghost, solo si hay errores).
- Avisos informativos (ámbar, lista corta) separados de errores (guinda, `role="alert"`).
- "Lotes por resolver" (caja `border-ambar/40 bg-ambar/10`): un renglón blanco por envío con documentos, modelo, id del lote si se conoce y motivo. Acciones "Pasar a captura manual" (secondary) y "Reenviar" (ghost), cada una con confirmación inline; la de reenviar advierte que puede duplicar el costo.
- Lista corta de documentos para captura manual o con error, con enlace a su captura.
- Mientras haya trabajo en curso revisa solo cada 2 min con la pestaña visible.

**Estado en la miniatura** (solo documentos pendientes): chip `bg-white/95 text-[9px]` abajo a la izquierda: "En cola" zinc, "Leyendo" magenta, "Texto listo" sky, "A mano" ámbar, "Error" guinda. No compite con el punto magenta/verde de captura.

**Sugerencia en la captura** (`components/cuantiva/SugerenciaTranscripcion.tsx`): bloque `border-sky-100 bg-sky-50/40` bajo el navegador de documentos, solo si el documento está pendiente y sin folio.

- Se actualiza sola mientras está en proceso o aún sin resultado (30 s, con espera creciente si no hay fila o falla; pausa con la pestaña oculta). La línea de "en proceso" lo dice.
- Encabezado colapsable (tipo de documento + confianza + "revísalo contra la imagen").
- Dudas en caja ámbar. Valores con `[?]` o `[ilegible]` resaltados en ámbar.
- Datos sugeridos (nombre, teléfono, domicilio, lo que pide) con botón "Usar" solo si el campo destino está vacío; si no, "Campo con texto". Nunca se reemplaza texto existente ni se confirma la captura.
- "Usar en Transcripción" (pill guinda) deshabilitado si el campo ya tiene texto; "Copiar" como alternativa.
- En proceso, manual o error: una sola línea informativa (zinc o ámbar), sin acciones.
