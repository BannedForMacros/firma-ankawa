"use client";

import { useState } from "react";
import { Clock } from "lucide-react";
import type { SesionDetalleDto } from "@/lib/types";
import { aInputFechaHora, desdeInputFechaHora, fechaHoraCorta } from "@/lib/dates";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Campo = "fechaAudiencia" | "horaTermino";

interface HorarioActaProps {
  sesion: SesionDetalleDto;
  onChange: () => void;
}

/** Horas de inicio y término que se colocan en los espacios "XX" del acta. */
export function HorarioActa({ sesion, onChange }: HorarioActaProps) {
  const [editando, setEditando] = useState<Campo | null>(null);
  const [valor, setValor] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const abierta = sesion.status === "OPEN";
  const conFirmas = sesion.firmas.length > 0;
  const faltaTermino =
    abierta &&
    sesion.documentos.some((doc) => doc.marcadores.some((m) => m.estado === "FALTA_TERMINO"));

  const editar = (campo: Campo): void => {
    const actual = sesion[campo];
    setValor(aInputFechaHora(actual ? new Date(actual) : new Date()));
    setError(null);
    setEditando(campo);
  };

  const guardar = async (): Promise<void> => {
    if (!editando) return;
    if (!valor) {
      setError("Indique la fecha y la hora.");
      return;
    }
    setGuardando(true);
    setError(null);
    try {
      const res = await fetch(`/api/sesiones/${sesion.id}/horario`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [editando]: desdeInputFechaHora(valor).toISOString() }),
      });
      const cuerpo = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setError(cuerpo?.error ?? "No se pudo guardar la hora. Intente nuevamente.");
        return;
      }
      setEditando(null);
      onChange();
    } catch {
      setError("No se pudo conectar con el servidor. Verifique su conexión.");
    } finally {
      setGuardando(false);
    }
  };

  const campos: Array<{ campo: Campo; titulo: string; accion: string; editable: boolean }> = [
    {
      campo: "fechaAudiencia",
      titulo: "Inicio",
      accion: "Corregir",
      editable: abierta && !conFirmas,
    },
    {
      campo: "horaTermino",
      titulo: "Término",
      accion: sesion.horaTermino ? "Corregir" : "Registrar hora de término",
      editable: abierta && (!conFirmas || (faltaTermino && !sesion.horaTermino)),
    },
  ];

  return (
    <section className="rounded-[var(--radius-brand)] border border-humo-200 bg-white p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-ciruela-700">
        <Clock className="h-4 w-4 text-ciruela-400" strokeWidth={1.5} aria-hidden="true" />
        Horario del acta
      </h2>
      <p className="mt-0.5 text-xs text-ciruela-400">
        {abierta && conFirmas
          ? "Ya hay firmas registradas, por eso el horario no se puede corregir."
          : "Se coloca automáticamente donde el acta diga XX:XX horas del XX."}
      </p>

      {faltaTermino ? (
        <Alert variant="warning" className="mt-3">
          <AlertTitle>Firmas en espera</AlertTitle>
          <AlertDescription>
            El acta pide la hora de término. Regístrela al concluir la audiencia para habilitar
            las firmas.
          </AlertDescription>
        </Alert>
      ) : null}

      <dl className="mt-3 grid gap-3 sm:grid-cols-2">
        {campos.map(({ campo, titulo, accion, editable }) => {
          const actual = sesion[campo];
          return (
            <div key={campo} className="rounded-[var(--radius-brand)] bg-humo-50 px-3 py-2.5">
              <dt className="text-xs text-ciruela-400">{titulo}</dt>
              <dd className="mt-0.5 text-sm font-semibold tabular-nums text-ciruela-700">
                {actual ? fechaHoraCorta(new Date(actual)) : "Sin registrar"}
              </dd>
              {editable && editando !== campo ? (
                <Button
                  variant={campo === "horaTermino" && faltaTermino ? "primary" : "link"}
                  size="sm"
                  className={campo === "horaTermino" && faltaTermino ? "mt-2" : "h-7 px-0"}
                  disabled={guardando}
                  onClick={() => editar(campo)}
                >
                  {accion}
                </Button>
              ) : null}
            </div>
          );
        })}
      </dl>

      {editando ? (
        <form
          className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            void guardar();
          }}
        >
          <div className="grid flex-1 gap-1.5">
            <Label htmlFor="ha-fecha">
              {editando === "horaTermino" ? "Hora de término" : "Hora de inicio"}
            </Label>
            <Input
              id="ha-fecha"
              type="datetime-local"
              value={valor}
              onChange={(e) => setValor(e.target.value)}
              disabled={guardando}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "ha-error" : undefined}
              autoFocus
            />
          </div>
          <div className="flex gap-2">
            <Button type="submit" disabled={guardando}>
              {guardando ? "Guardando…" : "Guardar hora"}
            </Button>
            <Button variant="ghost" disabled={guardando} onClick={() => setEditando(null)}>
              Cancelar
            </Button>
          </div>
        </form>
      ) : null}
      {editando && error ? (
        <p id="ha-error" role="alert" className="mt-1.5 text-xs text-guinda-600">
          {error}
        </p>
      ) : null}
    </section>
  );
}
