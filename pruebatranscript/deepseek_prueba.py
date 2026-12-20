"""
Prueba de transcripción con la API de DeepSeek (modelo deepseek-flash, con visión).

Lee DEEPSEEK_API_KEY del entorno o de control-solicitudes/.env.local.
Manda cada hoja de esta carpeta y guarda el resultado en
resultados/opcion2-deepseek.md (y el JSON crudo en resultados/deepseek-json/).

Uso:
  python3 deepseek_prueba.py
"""

import base64
import json
import os
import time
import urllib.error
import urllib.request
from pathlib import Path

CARPETA = Path(__file__).resolve().parent
ENV_LOCAL = CARPETA.parent / ".env.local"
URL = "https://api.deepseek.com/chat/completions"
MODELO = "deepseek-flash"

INSTRUCCIONES = """Eres capturista de un sistema de peticiones ciudadanas en Guerrero, México.
Recibes la foto de una hoja: puede ser un formato "Cuéntame tu petición" llenado a mano,
una carta manuscrita o un oficio impreso. Transcribe y extrae los datos.

Reglas:
- No inventes nada. Si un dato no viene, usa null.
- Si una palabra o dígito es dudoso, ponlo y agrega " [?]" al final del valor.
- Ignora texto que se transparenta del reverso de la hoja.
- Los teléfonos van como 10 dígitos sin espacios.

Responde solo con json con esta forma exacta:
{
  "tipo_documento": "formato_manuscrito | carta_manuscrita | oficio_impreso | otro",
  "confianza": "alta | media | baja",
  "nombre": "...",
  "telefono": "...",
  "telefono_alterno": "...",
  "colonia": "...",
  "municipio": "...",
  "seccion_electoral": "...",
  "fecha": "...",
  "quien_envia": "...",
  "anotaciones_del_equipo": "...",
  "categoria_sugerida": "...",
  "urgencia_sugerida": "baja | media | alta",
  "peticion_resumen": "...",
  "transcripcion_completa": "..."
}"""


def leer_api_key() -> str:
    key = os.environ.get("DEEPSEEK_API_KEY", "").strip()
    if key:
        return key
    if ENV_LOCAL.exists():
        for linea in ENV_LOCAL.read_text(encoding="utf-8").splitlines():
            if linea.strip().startswith("DEEPSEEK_API_KEY="):
                return linea.split("=", 1)[1].strip().strip('"').strip("'")
    raise SystemExit("Falta DEEPSEEK_API_KEY (en el entorno o en control-solicitudes/.env.local)")


def transcribir(key: str, imagen: Path) -> tuple[dict, dict]:
    b64 = base64.b64encode(imagen.read_bytes()).decode("ascii")
    cuerpo = {
        "model": MODELO,
        "max_tokens": 4000,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": INSTRUCCIONES},
            {
                "role": "user",
                "content": [
                    {
                        "type": "image_url",
                        "image_url": {"url": f"data:image/jpeg;base64,{b64}", "detail": "high"},
                    },
                    {"type": "text", "text": "Transcribe esta hoja y responde en json."},
                ],
            },
        ],
    }
    req = urllib.request.Request(
        URL,
        data=json.dumps(cuerpo).encode("utf-8"),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}"},
    )
    for intento in range(3):
        try:
            with urllib.request.urlopen(req, timeout=180) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            raise SystemExit(f"{imagen.name}: error HTTP {e.code}: {e.read().decode('utf-8', 'replace')[:500]}")
        contenido = (data["choices"][0]["message"].get("content") or "").strip()
        if contenido:  # la doc avisa que a veces regresa contenido vacío
            return json.loads(contenido), data.get("usage", {})
        time.sleep(2)
    raise SystemExit(f"{imagen.name}: la API regresó contenido vacío 3 veces")


def main():
    key = leer_api_key()
    salida = CARPETA / "resultados"
    crudos = salida / "deepseek-json"
    crudos.mkdir(parents=True, exist_ok=True)
    hojas = sorted(CARPETA.glob("*.jpeg"), key=lambda p: int("".join(filter(str.isdigit, p.stem)) or 0))

    partes = [f"# Prueba de transcripción - Opción 2: DeepSeek ({MODELO})\n"]
    total_in = total_out = 0
    for hoja in hojas:
        inicio = time.time()
        datos, uso = transcribir(key, hoja)
        seg = time.time() - inicio
        total_in += uso.get("prompt_tokens", 0)
        total_out += uso.get("completion_tokens", 0)
        (crudos / f"{hoja.stem}.json").write_text(json.dumps(datos, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"{hoja.name}: {seg:.1f}s, tokens in={uso.get('prompt_tokens')} out={uso.get('completion_tokens')}", flush=True)

        partes.append(f"\n---\n\n## {hoja.name}\n\nConfianza: {datos.get('confianza')} ({seg:.1f} s)\n\n**Campos**")
        for campo, valor in datos.items():
            if campo != "transcripcion_completa":
                partes.append(f"- {campo}: {valor}")
        partes.append("\n**Transcripción**\n")
        partes.append("> " + str(datos.get("transcripcion_completa") or "").replace("\n", "\n> "))

    partes.append(f"\n---\n\nTokens totales: entrada {total_in}, salida {total_out}.")
    (salida / "opcion2-deepseek.md").write_text("\n".join(partes) + "\n", encoding="utf-8")
    print(f"Listo: {salida / 'opcion2-deepseek.md'}")


if __name__ == "__main__":
    main()
