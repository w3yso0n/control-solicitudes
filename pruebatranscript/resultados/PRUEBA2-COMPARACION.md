# Prueba 2: qué combinación lee mejor y más barato

Fecha: 22 de diciembre de 2026. 29 fotos (`1` a `21` + `hoja1`, `hoja2`, `hoja3`, `hoja4`, `hoja5`, `hoja8`, `hoja9`, `hoja10`), **reducidas a 1600 px con el mismo código de producción** antes de leerlas.

## Cómo se hizo

- Cada combinación leyó las 29 fotos con las **instrucciones nuevas de producción** (ver "Cambios a las instrucciones").
- Se corrió en Claude Code (el chat), no en la API. Por eso:
  - **No mide tokens ni dinero** (el costo es un estimado por lógica de tokens, abajo).
  - El "Sonnet" del chat reportó ser la versión 5.6; producción usa 5.5.
  - Al leer 29 fotos seguidas, dos agentes revolvieron etiquetas (la clasificación v2 cruzó la 20 y la 21; Opus bajo se saltó `hoja1` y corrió las demás). Se verificó aparte. En producción no pasa: cada foto va en su propia solicitud.
- Los datos en disputa se revisaron a ojo contra la foto.

Archivos de esta prueba:

| Archivo | Qué es |
|---|---|
| `clasificacion-haiku-instruccion-vieja.md` | Haiku con la instrucción que estaba en producción |
| `clasificacion-haiku-instruccion-nueva.md` | Haiku con la primera versión nueva (tenía un error con la 21) |
| `clasificacion-haiku-instruccion-nueva-v2.md` | Haiku con la versión final (filas 20 y 21 cruzadas por el agente; verificadas aparte) |
| `prueba2-sonnet-bajo.md` | Sonnet, razonamiento bajo |
| `prueba2-sonnet-medio.md` | Sonnet, razonamiento medio |
| `prueba2-opus-bajo.md` | Opus, razonamiento bajo (etiquetas de `hoja*` corridas, ver arriba) |
| `prueba2-opus-medio.md` | Opus, razonamiento medio |
| `prueba2-haiku-medio.md` | Haiku como lector, razonamiento medio |

---

## 1. ¿Por qué dicen "A mano" las fotos 9, 13, 16 y 21? ¿Se gastó Opus en ellas?

| Foto | Qué es |
|---|---|
| 9 | Hoja impresa con fotos de un camino con lodo |
| 13 | Captura impresa de Google Maps |
| 16 | Copia de una credencial del INE |
| 21 | Hoja impresa con fotos de una cancha |

**No se gastó Opus ni Sonnet en ellas.** En el código (`lib/transcripcion/interpretar.ts`, `decidirClasificacion`), cuando Haiku responde "no es documento" la hoja pasa **directo** a "A mano" y nunca entra a la etapa de transcripción. Cada una costó solo la clasificación de Haiku: **~0.03 centavos de dólar**.

La etiqueta decía "A mano" porque era la única salida para "no se puede transcribir". Con el cambio de hoy, el motivo dice **"No es una petición (anexo o foto)"**.

Haiku con la instrucción **vieja** ya separaba bien estas 4. Pero esa instrucción decía "no es un documento **con texto**", y una credencial o un mapa sí tienen texto: algún anexo con más texto podía colarse como "impreso" y mandarse a leer. Por eso se cambió la regla (abajo).

## 2. Cambios a las instrucciones (ya aplicados en `lib/transcripcion/prompts.ts`)

**Clasificación (Haiku):** ahora decide si es una **petición** (carta, oficio, solicitud, formato). Todo lo demás es anexo aunque tenga texto: credenciales (INE, pasaporte, CURP), fotos de lugares, obras, objetos o personas, mapas, capturas, recibos, actas, listas de firmas sin petición y hojas en blanco. Si en la misma hoja hay petición y fotos, cuenta como petición. **Solo cuenta la hoja del frente**: no el texto que se transparenta ni el de hojas que asoman.

Resultado con las 29 fotos:

| Instrucción | Anexos detectados (9, 13, 16, 21) | Peticiones mal descartadas |
|---|---|---|
| Vieja | 4 de 4 | 0 |
| Nueva v1 | 3 de 4 (**la 21 la mandó a leer** por el texto que se transparentaba) | 0 |
| **Nueva v2 (la que quedó)** | **4 de 4** | **0** |

**Transcripción (Sonnet/Opus):** "copia el documento COMPLETO, palabra por palabra… nunca abrevies con [...], etc. ni con una descripción; el único lugar para resumir es `peticion_resumen`".

Resultado: las 5 combinaciones copiaron el texto completo (largo casi igual: ~30,000 caracteres en total cada una). La `hoja5` y la `hoja8`, que en la prueba anterior Opus bajo **resumió**, ahora salen completas (~1,030 y ~2,450 caracteres).

## 3. Calidad: teléfonos (el dato más difícil)

Los nombres y los textos impresos coincidieron en todas las combinaciones. Las diferencias están en los **teléfonos escritos a mano** (cuadritos de los formatos y números en los márgenes). Verificados contra la foto:

| Foto | Real (revisado a ojo) | Sonnet bajo | Sonnet medio | Opus bajo | Opus medio | Haiku medio |
|---|---|---|---|---|---|---|
| 6 (circulado a mano) | 7472558824 | 7472[?]58824 (dudoso) | **correcto** | **correcto** | **correcto** (con [?]) | 7472**8**58824 **sin marcar** |
| hoja4 (cuadritos) | 7442496496 | 744**3**4964**4**6 [?] | 744**3**496496 [?] | (corrido) | **744249[?]6496** | 744**9**4969**9**6 [?] |
| hoja8 (margen) | 7411040565 [?] | 741**0405695** [?] | **correcto** [?] | (corrido) | **correcto** [?] | 7**9**11040565 [?] |
| hoja10 (cuadritos) | 7441761096 | **correcto** | **correcto** | (corrido) | **correcto** [?] | 744**1360946** [?] |
| 7 (cuadritos, muy dudoso) | ~77451149·3 | dudoso | dudoso | más cercano | más cercano | dudoso |
| hoja2, alterno | 744 3?8 4248 (3 o 5, ambiguo) | 5 | 5 | 5 | 5 | 5 |
| 14 (nota) | 7331189418 | correcto | correcto | correcto | correcto [?] | **solo 8 dígitos** |

Lectura:

- **Opus medio** fue el mejor con los cuadritos y los márgenes, y marca lo dudoso.
- **Sonnet medio** quedó muy cerca: falló un dígito en hoja4, pero lo marcó como dudoso.
- **Sonnet bajo** se equivoca más en números a mano, aunque casi siempre los marca como dudosos.
- **Haiku como lector no sirve:** inventa dígitos, a veces sin marcarlos (foto 6).
- En todas, los números en cuadritos o márgenes **siempre** requieren que una persona los compare con la foto. Por eso la captura los resalta en ámbar.

## 4. Costo estimado (por lógica de tokens, en batch)

Supuestos por foto reducida: ~3,500 tokens de entrada (imagen ~2,500 + instrucciones). Salida visible ~500 tokens (texto + datos). Razonamiento: ~2,000 tokens en medio y ~500–1,000 en bajo; es la parte cara. La calibración viene del gasto real anterior.

| Lector | Por petición |
|---|---|
| Sonnet bajo | ~0.9–1.1 ¢ |
| Sonnet medio | ~1.6 ¢ |
| Opus bajo | ~1.7–2.2 ¢ |
| Opus medio | ~3.2 ¢ |
| Haiku medio | ~0.1 ¢ |
| Clasificar con Haiku (toda foto) | ~0.03 ¢ |

Mezcla real de esta muestra: **59 % impresas, 28 % manuscritas o mixtas, 14 % anexos** (los anexos solo pagan la clasificación).

| Configuración | Por foto subida | 10,000 fotos | Calidad |
|---|---|---|---|
| Actual: impresas Sonnet medio + manuscritas Opus medio | ~1.9 ¢ | **~190 USD** | La mejor |
| Impresas Sonnet **bajo** + manuscritas Opus medio | ~1.5 ¢ | **~150 USD** | Igual de buena en lo difícil |
| Todo Sonnet medio | ~1.4 ¢ | **~140 USD** | Muy buena; algún dígito de cuadritos marcado como dudoso |
| **Impresas Sonnet bajo + manuscritas Sonnet medio** | **~1.0 ¢** | **~105 USD** | Buena; igual que la anterior en manuscritas |
| Todo Sonnet bajo | ~0.85 ¢ | ~85 USD | Más dígitos dudosos en números a mano |
| Todo Haiku | ~0.1 ¢ | ~10 USD | **No aceptable** |

Nota: el gasto real anterior (~3 ¢ por hoja) fue más alto porque las fotos iban a resolución completa y el lote de producción tenía más manuscritas que esta muestra. Con fotos reducidas y esta mezcla, la configuración actual baja a ~1.9 ¢.

## 5. Recomendación

1. **Ya aplicado:** las instrucciones nuevas (clasificación v2 y "copiar completo"). Los anexos no gastan en lectura y el texto ya no se resume.
2. **Mejor costo-beneficio: impresas con Sonnet en esfuerzo bajo y manuscritas con Sonnet en esfuerzo medio** (~105 USD por 10,000). En impresas todas las combinaciones coinciden, así que el razonamiento medio no aporta. En manuscritas, Sonnet medio queda muy cerca de Opus y marca sus dudas.
3. **Si se quiere la máxima calidad en letra a mano**, dejar Opus medio solo para manuscritas (~150 USD por 10,000).
4. **No usar Haiku como lector.**

Hoy el esfuerzo es uno solo para toda la transcripción (`TRANSCRIPCION_EFFORT`). Para las opciones 2 y 3 hace falta un ajuste pequeño de código: un esfuerzo para impresas y otro para manuscritas (por ejemplo `TRANSCRIPCION_EFFORT_IMPRESO=low` y `TRANSCRIPCION_EFFORT_MANUSCRITO=medium`). Sin ese cambio, la opción más cercana con solo variables es **todo Sonnet medio** (`TRANSCRIPCION_MODELO_MANUSCRITO=claude-sonnet-5-5`), ~140 USD por 10,000.

## Limitaciones

- 29 fotos es una muestra chica; los porcentajes de impresas, manuscritas y anexos de producción pueden variar.
- Corrida en el chat, no en la API: la versión de Sonnet difiere (5.6 frente a 5.5) y no se pudo apagar el razonamiento ni medir tokens reales.
- La "verdad" de los teléfonos dudosos es una lectura a ojo de la foto. Algunos (foto 7, alterno de hoja2) son ambiguos incluso para una persona.
