import { AlertTriangle, Check } from "lucide-react";
import type { MarcadorActaDto } from "@/lib/types";

const MOMENTO = { INICIO: "Inicio", TERMINO: "Término" } as const;

function describir({ tipo, estado, valor }: MarcadorActaDto): string {
  const momento = tipo ? `${MOMENTO[tipo]}: ` : "";
  switch (estado) {
    case "COMPLETADO":
      return `${momento}${valor ?? "completado"}`;
    case "FALTA_TERMINO":
      return "Término: falta registrar la hora";
    case "FECHA_NO_COINCIDE":
      return `${momento}no se completó porque la fecha escrita en el acta no coincide con la de la sesión. Corrija la hora arriba o suba el acta corregida.`;
    case "SIN_RECONOCER":
      return `${momento}queda un XX que no se pudo completar. Revise el acta y súbala corregida.`;
    case "SIN_TEXTO":
      return "No se pudo leer el texto de este PDF (puede ser un escaneo). Verifique que no tenga XX pendientes.";
  }
}

/** Qué horas y fechas se colocaron en el documento y qué falta revisar. */
export function MarcadoresDocumento({ marcadores }: { marcadores: MarcadorActaDto[] }) {
  if (marcadores.length === 0) return null;
  return (
    <ul className="w-full space-y-1 border-t border-humo-200 pt-2">
      {marcadores.map((marcador, i) => {
        const listo = marcador.estado === "COMPLETADO";
        const Icono = listo ? Check : AlertTriangle;
        return (
          <li
            key={i}
            className={`flex items-start gap-1.5 text-xs tabular-nums ${listo ? "text-emerald-800" : "text-amber-800"}`}
          >
            <Icono className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
            {describir(marcador)}
          </li>
        );
      })}
    </ul>
  );
}
