import type { Prisma } from "@prisma/client";
import { completarMarcadores } from "@/lib/pdf/completar-marcadores";
import { guardarDocumentoCompletado } from "@/lib/storage";
import type { MarcadorActaDto } from "@/lib/types";

/** Lee el JSON persistido en SessionDocument.marcadores. */
export function leerMarcadores(valor: Prisma.JsonValue | null): MarcadorActaDto[] {
  return Array.isArray(valor) ? (valor as unknown as MarcadorActaDto[]) : [];
}

export function faltaHoraTermino(documentos: Array<{ marcadores: Prisma.JsonValue | null }>): boolean {
  return documentos.some((doc) =>
    leerMarcadores(doc.marcadores).some((m) => m.estado === "FALTA_TERMINO"),
  );
}

/**
 * Completa las horas y fechas "XX" de un acta y guarda el resultado como copia.
 * El original nunca se modifica. Si el PDF no se puede procesar, se conserva
 * tal cual y se avisa al operador mediante el marcador SIN_TEXTO.
 */
export async function completarActa(
  sessionId: string,
  docId: string,
  original: Buffer,
  horario: { fechaAudiencia: Date; horaTermino: Date | null },
): Promise<{ completedPath: string | null; marcadores: Prisma.InputJsonValue }> {
  let resultado: Awaited<ReturnType<typeof completarMarcadores>>;
  try {
    resultado = await completarMarcadores(original, {
      inicio: horario.fechaAudiencia,
      termino: horario.horaTermino,
    });
  } catch (error) {
    console.error(`[completarActa] No se pudo analizar el documento ${docId}:`, error);
    resultado = { buffer: null, marcadores: [{ tipo: null, estado: "SIN_TEXTO", valor: null }] };
  }
  return {
    completedPath: resultado.buffer
      ? await guardarDocumentoCompletado(sessionId, docId, resultado.buffer)
      : null,
    marcadores: resultado.marcadores as unknown as Prisma.InputJsonValue,
  };
}
