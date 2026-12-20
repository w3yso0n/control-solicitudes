# Resumen de la prueba de transcripción (2026-12-14)

8 hojas: 5 manuscritas (1, 2, 4, 5, 10) y 3 impresas (3, 8, 9).

| Hoja | Tipo | Claude (opción 1) | TrOCR inglés manuscrito | TrOCR español |
|---|---|---|---|---|
| 1 | Carta a mano | Completa; dudoso solo el apellido | Basura ("Angel false crusades") | Basura |
| 2 | Formato a mano | Completa, todos los campos | Basura | Solo el texto impreso del formato |
| 3 | Carta impresa limpia | Completa | Legible, sin acentos y con errores | Perfecta |
| 4 | Formato a mano | Completa; teléfono con dígitos dudosos | Basura | Solo el texto impreso del formato |
| 5 | Cuaderno a mano | Completa; firmas ilegibles | No detectó renglones | No detectó renglones |
| 8 | Oficio impreso con sellos | Completa, más teléfonos de los márgenes | (no revisado a detalle) | Solo encabezado y cierre; perdió el cuerpo |
| 9 | Carta impresa con transparencia | Completa | (no revisado a detalle) | Casi toda, con errores (nombre y teléfono mal) |
| 10 | Formato a mano | Completa | (no revisado a detalle) | Solo el nombre y la sección |

Conclusión:
- TrOCR no sirve para las hojas manuscritas, que son la mayoría. Con el modelo en español solo funciona en cartas impresas y limpias.
- TrOCR solo devuelve texto suelto: no separa nombre, teléfono, colonia ni petición, y mezcla el texto impreso del formato con lo escrito a mano.
- Claude leyó las 8 y sacó los campos ya separados, marcando lo dudoso.

Archivos:
- opcion1-claude.md
- opcion3-trocr-trocr-base-handwritten.md
- opcion3-trocr-trocr-base-spanish.md
- opcion4-haiku.md
- opcion5-sonnet.md
- ../trocr_prueba.py (script para volver a correr TrOCR)

## Opus 5.5 contra Sonnet 5.5 contra Haiku 5.5 (datos que difieren)

| Hoja | Campo | Opus | Sonnet | Haiku |
|---|---|---|---|---|
| 1 | Sentido de la petición | "ya tengo el apoyo para la cirugía pero ocupo unos estudios" | Igual que Opus | "Ya tengo estudios... pero ocupo de unos estudios" (contradictorio) |
| 1 | Municipio | Acapulco | Acapulco | no viene (sí viene en el encabezado) |
| 2 | Nombre | Isait | Isait [?] | Isai [?] |
| 2 | Teléfono | 7442964863 | 7442964863 [?] | 7492967863 [?] |
| 2 | Teléfono alterno | 7443384248 | 7443384248 [?] | 7449358-4248 [?] (11 dígitos) |
| 4 | Teléfono | 7442496496 [?] | 7449496496 [?] | 7474996496 [?] |
| 8 | Teléfonos del margen | 7411040565 y 7411146000 [?] | Igual que Opus | 7911040565 [?]; el segundo no lo leyó |
| 9 | Municipio | Chilpancingo | Chilpancingo | no viene |
| 10 | Teléfono | 7441761096 | 7441761096 [?] | 7441160996 [?] |

El texto de las peticiones, categorías y anotaciones ("Pendiente", "Resuelta", "Sin resolver") salió prácticamente igual en los tres.
Sonnet coincidió con Opus en todo salvo un teléfono (hoja 4), y marcó con [?] más datos (es más cauteloso).
La hoja 4 es el único caso donde los tres dan un teléfono distinto: ese lo tiene que verificar una persona contra la foto.

DeepSeek (opción 2): pendiente, la cuenta de API no tiene saldo (error 402 Insufficient Balance).

## Precios (consultados el 2026-12-14)

### Tarifas publicadas (USD por millón de tokens)

| Modelo | Entrada | Salida | Modo por lotes (Batch) |
|---|---|---|---|
| Claude Opus 5.5 | 4.00 | 20.00 | 50% de descuento |
| Claude Sonnet 5.5 | 2.00 | 10.00 | 50% de descuento |
| Claude Haiku 5.5 | 0.10 | 0.50 | 50% de descuento |
| DeepSeek deepseek-flash, horario pico | 0.30 | 1.20 | no tiene |
| DeepSeek deepseek-flash, fuera de pico | 0.15 | 0.60 | no tiene |

Horario pico de DeepSeek: lunes a viernes de 01:00 a 04:00 y de 06:00 a 10:00 UTC (19:00-22:00 y 00:00-04:00 hora del centro de México).
Fuera de pico cuesta la mitad.

### Costo estimado por hoja

Supuestos (se confirman con la primera corrida real, que devuelve los tokens exactos):
- Entrada: la foto (unos 1,600 tokens en Claude y como máximo 1,024 en DeepSeek) más unos 500 tokens de instrucciones.
- Salida: unos 1,000 tokens (los campos, la transcripción y el razonamiento del modelo).

"Al instante" = precio normal, la respuesta llega en segundos.
"Con descuento" = 50% menos. Cómo se obtiene cambia según el proveedor (ver última columna).

| Opción | Por hoja (al instante) | 1,000 hojas al instante | 1,000 hojas con descuento | Cómo se obtiene el descuento |
|---|---|---|---|---|
| Claude Opus 5.5 | 0.028 USD | 28 USD | 14 USD | Modo por lotes (Batch) |
| Claude Sonnet 5.5 | 0.014 USD | 14 USD | 7 USD | Modo por lotes (Batch) |
| Claude Haiku 5.5 | 0.0007 USD | 0.71 USD | 0.36 USD | Modo por lotes (Batch) |
| Mixta: Haiku todas + Opus solo las dudosas (~40%) | ~0.006 USD | ~6.30 USD | ~3.20 USD | Modo por lotes (Batch) |
| DeepSeek flash | 0.0017 USD | 1.65 USD | 0.83 USD | Mandar fuera del horario pico |
| TrOCR | 0 | 0 | 0 | No aplica (no sirve para letra a mano) |

En pesos (a unos 18 MXN por dólar), por cada 1,000 hojas en modo lotes: Opus ~250 MXN, Sonnet ~130 MXN, mixta ~60 MXN, DeepSeek ~15 MXN, Haiku ~6 MXN.

### Otras consideraciones

- Ninguna tiene cuota mensual: se paga solo lo que se procesa, con saldo prepagado (Anthropic desde 5 USD; DeepSeek también por recarga).
- Las suscripciones de chat (Claude Pro, DeepSeek) no incluyen la API: el saldo de la API se paga aparte.
- DeepSeek procesa los datos en servidores en China; Anthropic en Estados Unidos.
- El modo por lotes de Claude entrega en minutos u horas (máximo 24 h), suficiente para lotes que se suben al final del evento.

### Escenario: 10,000 hojas

Mismos supuestos por hoja. "Mixta" = Haiku lee todas y un porcentaje pasa a un segundo lector.
60% es lo que salió con estas 8 hojas de prueba; 40% sería con más cartas impresas.
Pesos a ~18 MXN por dólar.

| Opción | Al instante | Con descuento (Claude: por lotes; DeepSeek: fuera de pico) | En pesos (con descuento) |
|---|---|---|---|
| Opus 5.5 para todas | 280 USD | 140 USD | ~2,520 MXN |
| Mixta Haiku + Opus (60% a Opus) | 175 USD | 88 USD | ~1,580 MXN |
| Sonnet 5.5 para todas | 140 USD | 70 USD | ~1,260 MXN |
| Mixta Haiku + Opus (40% a Opus) | 119 USD | 60 USD | ~1,070 MXN |
| Mixta Haiku + Sonnet (60% a Sonnet) | 91 USD | 46 USD | ~820 MXN |
| DeepSeek flash (no probado) | 16.50 USD | 8.25 USD | ~150 MXN |
| Haiku 5.5 para todas | 7.10 USD | 3.55 USD | ~64 MXN |

## Cómo funciona el modo por lotes de Claude (Batch)

- Se mandan varias hojas en un solo envío y Claude las procesa en segundo plano.
- Cuesta 50% menos que el modo al instante, en Haiku, Sonnet y Opus por igual.
- No hay mínimo: un lote puede ser de 1 hoja. El máximo es de 100,000 solicitudes o 256 MB por lote; con fotos de ~250 KB caben varios cientos por envío, y si son más se parten en varios lotes.
- La mayoría termina en menos de una hora; el máximo es 24 horas. Los resultados quedan disponibles 29 días.
- El flujo mixto serían dos lotes seguidos: primero Haiku con todas, luego Opus solo con las dudosas.

## Recomendación de cómo ponerlo en la plataforma

Automático cada cierto tiempo, en modo por lotes, con un botón para casos urgentes:

1. El capturista de territorio sube el lote como hoy. Las hojas quedan como "en transcripción".
2. Cada 30-60 minutos una tarea automática junta las hojas pendientes y las manda en un lote a Haiku.
3. Al llegar los resultados, se aplican los filtros; las dudosas se mandan en otro lote a Opus.
4. Cuando terminan, la hoja aparece en la Bandeja con el formulario prellenado y lo dudoso en amarillo.
5. Botón "Leer ahora" en la Bandeja para una hoja urgente: va al instante, a precio normal.

Así casi todo se cobra a mitad de precio y el capturista de Bandeja tiene las hojas listas el mismo día.

## Conclusión con las tres pruebas de Claude

- Sonnet salió prácticamente igual que Opus a la mitad de precio: es el mejor segundo lector para el flujo mixto.
- Recomendado: Haiku lee todas; las dudosas (filtros) las vuelve a leer Sonnet; donde Haiku y Sonnet no coinciden en teléfono o nombre, se marca en amarillo para revisión humana.
- Costo estimado por 10,000 hojas en modo por lotes: ~46 USD (~820 MXN).
- Opción más simple: Sonnet para todas, ~70 USD (~1,260 MXN) por 10,000 hojas, sin filtros.
