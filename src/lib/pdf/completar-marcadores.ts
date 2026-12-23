import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFPage,
  PDFRawStream,
  PDFRef,
  PDFStream,
  decodePDFRawStream,
} from "pdf-lib";
import { partesFechaHora } from "@/lib/dates";
import { cargarPdfjs } from "@/lib/pdf/page-space";
import type { MarcadorActaDto } from "@/lib/types";

/**
 * Completa las horas y fechas que el acta trae como "XX".
 *
 * Reconoce frases como "siendo las XX:XX horas del XX de diciembre de 2026".
 * La primera corresponde al inicio de la audiencia y la última al término.
 * Cada "X" se reemplaza por un dígito dentro del propio texto del PDF, de modo
 * que se conservan la fuente, el tamaño y la posición originales.
 */

interface Caracter {
  c: string;
  flujo: number;
  /** Posición del byte (o del par hexadecimal) dentro del flujo. */
  pos: number;
  hex: boolean;
  fuente: PDFDict | null;
}

interface Flujo {
  pagina: PDFPage;
  texto: string;
  modificado: boolean;
}

const MESES =
  "enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre";

// El texto se compara sin espacios: Word parte las frases en fragmentos arbitrarios.
const FRASE = new RegExp(
  "siendolas([x_\\d]{1,2}[:.][x_\\d]{2})(?:horas|hrs?\\.?)?" +
    `(?:(?:del?)?(?:d.a|fecha)?([x_\\d]{1,2})de(${MESES}|x+|_+)del?(\\d{4}|x{4}|_{4}))?`,
  "gi",
);
const FRASE_DE_CIERRE =
  /^.{0,20}(luegodele.d|sedaporconcluid|sedaporterminad|sedaporfinalizad|culmin|finaliz|concluy)/i;
const PENDIENTE = new RegExp(`[x_]{2}[:.][x_]{2}|xxde(?:${MESES})`, "gi");
const HUECO = /[x_]/i;

const ESPACIO = /\s/;
const DELIMITADOR = /[\s()<>[\]{}/%]/;

function esFuenteSimple(fuente: PDFDict | null): boolean {
  return fuente !== null && fuente.get(PDFName.of("Subtype")) !== PDFName.of("Type0");
}

/** Las fuentes incrustadas suelen traer solo los glifos usados: hay que comprobarlo. */
function tieneGlifo(fuente: PDFDict | null, caracter: string): boolean {
  if (!fuente || !esFuenteSimple(fuente)) return false;
  const primero = fuente.lookup(PDFName.of("FirstChar"));
  const anchos = fuente.lookup(PDFName.of("Widths"));
  if (!(primero instanceof PDFNumber) || !(anchos instanceof PDFArray)) return true;
  const indice = caracter.charCodeAt(0) - primero.asNumber();
  if (indice < 0 || indice >= anchos.size()) return false;
  const ancho = anchos.lookup(indice);
  return ancho instanceof PDFNumber && ancho.asNumber() > 0;
}

/** Recorre los operadores de una página y devuelve sus caracteres con su posición. */
function leerCaracteres(
  texto: string,
  flujo: number,
  fuentes: PDFDict | undefined,
  estado: { fuente: PDFDict | null; pila: Array<PDFDict | null> },
): Caracter[] {
  const salida: Caracter[] = [];
  let ultimoNombre = "";
  let i = 0;

  const agregar = (c: string, pos: number, hex: boolean): void => {
    salida.push({
      c: esFuenteSimple(estado.fuente) ? c : "\uFFFD",
      flujo,
      pos,
      hex,
      fuente: estado.fuente,
    });
  };

  while (i < texto.length) {
    const ch = texto[i];
    if (ch === "%") {
      while (i < texto.length && texto[i] !== "\n" && texto[i] !== "\r") i++;
    } else if (ch === "(") {
      let nivel = 1;
      i++;
      while (i < texto.length && nivel > 0) {
        const s = texto[i];
        if (s === "\\") {
          const octal = /^[0-7]{1,3}/.exec(texto.slice(i + 1, i + 4));
          if (octal) {
            agregar(String.fromCharCode(parseInt(octal[0], 8) & 255), i, false);
            i += 1 + octal[0].length;
          } else {
            const siguiente = texto[i + 1] ?? "";
            if ("()\\".includes(siguiente)) agregar(siguiente, i, false);
            i += 2;
          }
          continue;
        }
        if (s === "(") nivel++;
        if (s === ")") nivel--;
        if (nivel > 0) agregar(s, i, false);
        i++;
      }
    } else if (ch === "<" && texto[i + 1] === "<") {
      i += 2;
    } else if (ch === "<") {
      const fin = texto.indexOf(">", i);
      if (fin < 0) break;
      for (let j = i + 1; j + 1 < fin; j += 2) {
        agregar(String.fromCharCode(parseInt(texto.slice(j, j + 2), 16) || 0), j, true);
      }
      i = fin + 1;
    } else if (ch === "/") {
      let j = i + 1;
      while (j < texto.length && !DELIMITADOR.test(texto[j])) j++;
      ultimoNombre = texto.slice(i + 1, j);
      i = j;
    } else if (DELIMITADOR.test(ch)) {
      i++;
    } else {
      let j = i;
      while (j < texto.length && !DELIMITADOR.test(texto[j])) j++;
      const operador = texto.slice(i, j);
      i = j;
      if (operador === "Tf") {
        const fuente = fuentes?.lookup(PDFName.of(ultimoNombre));
        estado.fuente = fuente instanceof PDFDict ? fuente : null;
      } else if (operador === "q") {
        estado.pila.push(estado.fuente);
      } else if (operador === "Q") {
        estado.fuente = estado.pila.pop() ?? null;
      } else if (operador === "ID") {
        // Imagen en línea: se salta su contenido binario.
        const fin = texto.slice(i).search(/\sEI\s/);
        i = fin < 0 ? texto.length : i + fin + 4;
      }
    }
  }
  return salida;
}

function decodificar(stream: PDFStream): string {
  const bytes =
    stream instanceof PDFRawStream ? decodePDFRawStream(stream).decode() : stream.getContents();
  return Buffer.from(bytes).toString("latin1");
}

async function extraerTextoSinEspacios(pdf: Buffer): Promise<string> {
  const pdfjs = await cargarPdfjs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(pdf), useSystemFonts: true }).promise;
  try {
    let texto = "";
    for (let n = 1; n <= doc.numPages; n++) {
      const contenido = await (await doc.getPage(n)).getTextContent();
      for (const item of contenido.items) if ("str" in item) texto += item.str;
    }
    return texto.replace(/\s+/g, "");
  } finally {
    await doc.destroy();
  }
}

const contarPendientes = (texto: string): number => (texto.match(PENDIENTE) ?? []).length;

export interface ResultadoCompletado {
  /** PDF completado, o null si no hubo nada que reemplazar. */
  buffer: Buffer | null;
  marcadores: MarcadorActaDto[];
}

export async function completarMarcadores(
  original: Buffer,
  horario: { inicio: Date; termino: Date | null },
): Promise<ResultadoCompletado> {
  const pdf = await PDFDocument.load(original);
  const flujos: Flujo[] = [];
  const referencias: Array<{ pagina: PDFPage; indice: number | null }> = [];
  const caracteres: Caracter[] = [];

  for (const pagina of pdf.getPages()) {
    const contenido = pagina.node.Contents();
    if (!contenido) continue;
    const fuentes = pagina.node.Resources()?.lookupMaybe(PDFName.of("Font"), PDFDict);
    const estado = { fuente: null, pila: [] };
    const total = contenido instanceof PDFArray ? contenido.size() : 1;
    for (let k = 0; k < total; k++) {
      const stream = contenido instanceof PDFArray ? contenido.lookup(k) : contenido;
      if (!(stream instanceof PDFStream)) continue;
      const texto = decodificar(stream);
      referencias.push({ pagina, indice: contenido instanceof PDFArray ? k : null });
      flujos.push({ pagina, texto, modificado: false });
      for (const c of leerCaracteres(texto, flujos.length - 1, fuentes, estado)) {
        if (!ESPACIO.test(c.c)) caracteres.push(c);
      }
    }
  }

  const textoPlano = caracteres.map((c) => c.c).join("");
  const frases = [...textoPlano.matchAll(FRASE)];
  const marcadores: MarcadorActaDto[] = [];
  let pendientesExplicados = 0;

  frases.forEach((frase, n) => {
    const [entera, hora, dia, mes, anio] = frase;
    if (![hora, dia, mes, anio].some((v) => v !== undefined && /^[x_\d:.]+$/i.test(v) && HUECO.test(v))) {
      return;
    }
    const inicioFrase = frase.index;
    const resto = textoPlano.slice(inicioFrase + entera.length, inicioFrase + entera.length + 60);
    const esCierre = FRASE_DE_CIERRE.test(resto) || (n > 0 && n === frases.length - 1);
    const tipo = esCierre ? "TERMINO" : n === 0 ? "INICIO" : null;

    const omitir = (estado: MarcadorActaDto["estado"]): void => {
      pendientesExplicados += contarPendientes(entera);
      marcadores.push({ tipo, estado, valor: null });
    };

    // "XX:XX p. m." pide formato de 12 horas: se deja para revisión manual.
    if (tipo === null || /^[ap]\.?m\b/i.test(resto)) return omitir("SIN_RECONOCER");
    const fecha = tipo === "INICIO" ? horario.inicio : horario.termino;
    if (!fecha) return omitir("FALTA_TERMINO");

    const p = partesFechaHora(fecha);
    const mesEscrito = mes?.toLowerCase().replace("setiembre", "septiembre");
    if (mesEscrito && HUECO.test(mesEscrito) && /^[x_]+$/.test(mesEscrito)) {
      return omitir("SIN_RECONOCER");
    }
    if (
      (mesEscrito && mesEscrito !== p.mes) ||
      (dia && !HUECO.test(dia) && Number(dia) !== Number(p.dia)) ||
      (anio && !HUECO.test(anio) && anio !== p.anio)
    ) {
      return omitir("FECHA_NO_COINCIDE");
    }

    // Posición de cada grupo dentro de la frase, en orden de aparición.
    const cambios: Array<{ caracter: Caracter; digito: string }> = [];
    let cursor = 0;
    for (const [escrito, valor] of [
      [hora, `${p.hora}:${p.minuto}`],
      [dia, p.dia],
      [mes, null],
      [anio, p.anio],
    ] as Array<[string | undefined, string | null]>) {
      if (escrito === undefined) continue;
      const desde = entera.indexOf(escrito, cursor);
      cursor = desde + escrito.length;
      if (valor === null || !HUECO.test(escrito)) continue;
      if (escrito.length !== valor.length) return omitir("SIN_RECONOCER");
      for (let k = 0; k < escrito.length; k++) {
        if (HUECO.test(escrito[k])) {
          cambios.push({ caracter: caracteres[inicioFrase + desde + k], digito: valor[k] });
        } else if (/\d/.test(escrito[k]) && escrito[k] !== valor[k]) {
          return omitir("FECHA_NO_COINCIDE");
        }
      }
    }
    if (cambios.some(({ caracter, digito }) => !tieneGlifo(caracter.fuente, digito))) {
      return omitir("SIN_RECONOCER");
    }

    for (const { caracter, digito } of cambios) {
      const flujo = flujos[caracter.flujo];
      const nuevo = caracter.hex ? digito.charCodeAt(0).toString(16).padStart(2, "0") : digito;
      // Mismo largo que lo reemplazado: el resto de posiciones sigue siendo válido.
      flujo.texto =
        flujo.texto.slice(0, caracter.pos) + nuevo + flujo.texto.slice(caracter.pos + nuevo.length);
      flujo.modificado = true;
    }
    const horaFinal = HUECO.test(hora) ? `${p.hora}:${p.minuto}` : hora;
    marcadores.push({
      tipo,
      estado: "COMPLETADO",
      valor: `${horaFinal} horas${dia ? ` del ${p.dia} de ${p.mes} de ${p.anio}` : ""}`,
    });
  });

  flujos.forEach((flujo, k) => {
    if (!flujo.modificado) return;
    const ref: PDFRef = pdf.context.register(
      pdf.context.flateStream(Uint8Array.from(Buffer.from(flujo.texto, "latin1"))),
    );
    const { pagina, indice } = referencias[k];
    const contenido = pagina.node.Contents();
    if (indice !== null && contenido instanceof PDFArray) contenido.set(indice, ref);
    else pagina.node.set(PDFName.of("Contents"), ref);
  });

  const buffer = flujos.some((f) => f.modificado) ? Buffer.from(await pdf.save()) : null;

  // Comprobación independiente, con otro lector, sobre el documento resultante.
  const textoFinal = await extraerTextoSinEspacios(buffer ?? original);
  if (textoFinal.length === 0) {
    marcadores.push({ tipo: null, estado: "SIN_TEXTO", valor: null });
  } else if (contarPendientes(textoFinal) > pendientesExplicados) {
    marcadores.push({ tipo: null, estado: "SIN_RECONOCER", valor: null });
  }

  return { buffer, marcadores };
}
