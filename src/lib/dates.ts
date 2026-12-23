const MESES = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
] as const;

const TIME_ZONE = "America/Lima";

export interface PartesFechaHora {
  dia: string;
  mes: string;
  anio: string;
  hora: string;
  minuto: string;
}

/** Componentes de fecha y hora en Lima, con dos dígitos (el mes, en letras). */
export function partesFechaHora(date: Date): PartesFechaHora {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? "";
  return {
    dia: get("day"),
    mes: MESES[Number(get("month")) - 1] ?? "",
    anio: get("year"),
    hora: get("hour"),
    minuto: get("minute"),
  };
}

/** Valor para `<input type="datetime-local">` en hora de Lima. */
export function aInputFechaHora(date: Date): string {
  const p = partesFechaHora(date);
  const mes = String(MESES.findIndex((m) => m === p.mes) + 1).padStart(2, "0");
  return `${p.anio}-${mes}-${p.dia}T${p.hora}:${p.minuto}`;
}

/** Interpreta un `datetime-local` como hora de Lima (UTC-5, sin horario de verano). */
export function desdeInputFechaHora(valor: string): Date {
  return new Date(`${valor.slice(0, 16)}:00-05:00`);
}

/** "22/12/2026, 17:00" */
export function fechaHoraCorta(date: Date): string {
  const p = partesFechaHora(date);
  return `${fechaCorta(date)}, ${p.hora}:${p.minuto}`;
}

function partsInLima(date: Date): { day: number; month: number; year: number } {
  const parts = new Intl.DateTimeFormat("es-PE", {
    timeZone: TIME_ZONE,
    day: "numeric",
    month: "numeric",
    year: "numeric",
  }).formatToParts(date);
  const get = (type: string): number =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { day: get("day"), month: get("month"), year: get("year") };
}

/** "Firmado en señal de conformidad a los N días del mes de X de YYYY." */
export function leyendaConformidad(date: Date): string {
  const { day, month, year } = partsInLima(date);
  const mes = MESES[month - 1] ?? "";
  const dias = day === 1 ? "al 1 día" : `a los ${day} días`;
  return `Firmado en señal de conformidad ${dias} del mes de ${mes} de ${year}.`;
}

/** Fecha corta peruana: 31/07/2026 */
export function fechaCorta(date: Date): string {
  return new Intl.DateTimeFormat("es-PE", {
    timeZone: TIME_ZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
}

/** Fecha y hora completas para auditoría y pies de página. */
export function fechaHoraLegal(date: Date): string {
  return new Intl.DateTimeFormat("es-PE", {
    timeZone: TIME_ZONE,
    day: "2-digit",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
}
