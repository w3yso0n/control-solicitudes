"""
Prueba de TrOCR (opción 3) sobre las hojas de pruebatranscript/.

TrOCR solo reconoce UNA línea de texto por imagen, así que primero se
recortan los renglones de la hoja (OpenCV) y luego se pasa cada recorte
al modelo. El resultado se guarda en resultados/opcion3-trocr-<modelo>.md.

Uso:
  python trocr_prueba.py <carpeta_hojas> <modelo_hf> [<modelo_hf> ...]
"""

import sys
import time
from pathlib import Path

import cv2
import numpy as np
import torch
from PIL import Image
from transformers import TrOCRProcessor, VisionEncoderDecoderModel


def recortar_renglones(ruta: Path):
    """Devuelve una lista de recortes (PIL) en orden de lectura."""
    img = cv2.imread(str(ruta))
    gris = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    binaria = cv2.adaptiveThreshold(
        gris, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 31, 15
    )
    # Quitar los renglones impresos del formato (líneas horizontales largas).
    ancho = img.shape[1]
    kernel_linea = cv2.getStructuringElement(cv2.MORPH_RECT, (ancho // 8, 1))
    lineas = cv2.morphologyEx(binaria, cv2.MORPH_OPEN, kernel_linea)
    texto = cv2.subtract(binaria, lineas)
    texto = cv2.medianBlur(texto, 3)

    # Unir letras de un mismo renglón en un bloque.
    kernel_union = cv2.getStructuringElement(cv2.MORPH_RECT, (ancho // 25, 7))
    bloques = cv2.dilate(texto, kernel_union, iterations=1)
    contornos, _ = cv2.findContours(bloques, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

    cajas = []
    for c in contornos:
        x, y, w, h = cv2.boundingRect(c)
        if w < 25 or h < 12 or h > img.shape[0] * 0.15:
            continue
        cajas.append((x, y, w, h))

    # Orden de lectura: por renglón (y aproximada) y luego de izquierda a derecha.
    cajas.sort(key=lambda b: (b[1] // 25, b[0]))
    recortes = []
    for x, y, w, h in cajas:
        m = 6
        y0, y1 = max(0, y - m), min(img.shape[0], y + h + m)
        x0, x1 = max(0, x - m), min(img.shape[1], x + w + m)
        recorte = cv2.cvtColor(img[y0:y1, x0:x1], cv2.COLOR_BGR2RGB)
        recortes.append(Image.fromarray(recorte))
    return recortes


def main():
    carpeta = Path(sys.argv[1])
    modelos = sys.argv[2:]
    salida_dir = carpeta / "resultados"
    salida_dir.mkdir(exist_ok=True)
    dispositivo = "mps" if torch.backends.mps.is_available() else "cpu"
    hojas = sorted(carpeta.glob("*.jpeg"), key=lambda p: int("".join(filter(str.isdigit, p.stem)) or 0))

    for nombre_modelo in modelos:
        print(f"== {nombre_modelo}", flush=True)
        processor = TrOCRProcessor.from_pretrained(nombre_modelo)
        model = VisionEncoderDecoderModel.from_pretrained(nombre_modelo).to(dispositivo)
        model.eval()

        partes = [
            f"# Prueba de transcripción - Opción 3: TrOCR ({nombre_modelo})\n",
            "Generado automáticamente por trocr_prueba.py. Cada renglón es un recorte de la hoja pasado al modelo.\n",
        ]
        for hoja in hojas:
            inicio = time.time()
            recortes = recortar_renglones(hoja)
            lineas = []
            for i in range(0, len(recortes), 8):
                lote = recortes[i : i + 8]
                pixeles = processor(images=lote, return_tensors="pt").pixel_values.to(dispositivo)
                with torch.no_grad():
                    ids = model.generate(pixeles, max_new_tokens=64)
                lineas.extend(processor.batch_decode(ids, skip_special_tokens=True))
            seg = time.time() - inicio
            print(f"  {hoja.name}: {len(recortes)} recortes en {seg:.1f}s", flush=True)
            partes.append(f"\n---\n\n## {hoja.name}\n\n{len(recortes)} recortes, {seg:.1f} s\n\n```")
            partes.extend(lineas)
            partes.append("```")

        archivo = salida_dir / f"opcion3-trocr-{nombre_modelo.split('/')[-1]}.md"
        archivo.write_text("\n".join(partes) + "\n", encoding="utf-8")
        print(f"  -> {archivo}", flush=True)


if __name__ == "__main__":
    main()
