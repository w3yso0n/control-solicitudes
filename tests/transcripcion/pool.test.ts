import { ejecutarConLimite } from "@/lib/transcripcion/pool";
import assert from "node:assert/strict";
import { describe, it } from "node:test";

const tick = () => new Promise((r) => setTimeout(r, 1));

describe("ejecutarConLimite", () => {
  it("nunca supera la concurrencia indicada y procesa todo", async () => {
    let activas = 0;
    let maximo = 0;
    const items = Array.from({ length: 25 }, (_, i) => i);
    const { hechos, sinIniciar } = await ejecutarConLimite(
      items,
      4,
      async (n) => {
        activas++;
        maximo = Math.max(maximo, activas);
        await tick();
        activas--;
        return n * 2;
      },
      { fin: Date.now() + 60_000 },
    );
    assert.equal(maximo, 4);
    assert.equal(hechos.length, 25);
    assert.equal(sinIniciar.length, 0);
    assert.deepEqual(
      hechos.map((h) => h.resultado).sort((a, b) => a - b),
      items.map((n) => n * 2),
    );
  });

  it("al agotarse el tiempo no arranca nuevas y devuelve las pendientes", async () => {
    let ahora = 0;
    const { hechos, sinIniciar } = await ejecutarConLimite(
      [1, 2, 3, 4, 5, 6],
      2,
      async (n) => {
        ahora += 10; // cada tarea "tarda" 10 ms simulados
        return n;
      },
      { fin: 30, reloj: () => ahora },
    );
    assert.ok(hechos.length < 6);
    assert.equal(hechos.length + sinIniciar.length, 6);
    // Las no iniciadas son las del final (orden FIFO).
    assert.deepEqual(sinIniciar, [1, 2, 3, 4, 5, 6].slice(hechos.length));
  });

  it("detener() corta en cuanto se marca un error de configuración", async () => {
    let error = false;
    const { hechos, sinIniciar } = await ejecutarConLimite(
      [1, 2, 3, 4],
      1,
      async (n) => {
        if (n === 2) error = true;
        return n;
      },
      { fin: Date.now() + 60_000, detener: () => error },
    );
    assert.equal(hechos.length, 2);
    assert.deepEqual(sinIniciar, [3, 4]);
  });
});
