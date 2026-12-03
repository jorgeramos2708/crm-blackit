export const COMPANY_DOCUMENT_MAX_BYTES = 25 * 1024 * 1024;
export const COMPANY_DOCUMENT_EXTENSIONS = [
  ".pdf",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
] as const;

const ALLOWED_MIMES = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/octet-stream",
  "application/zip",
  "application/x-zip-compressed",
]);

const OLE_SIGNATURE = Buffer.from([
  0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1,
]);
const ZIP_SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

export interface CompanyDocumentInput {
  filename: string;
  mimetype?: string;
  bytes: Buffer;
  size?: number;
}

export function companyDocumentExtension(filename: string): string {
  const normalized = String(filename || "")
    .trim()
    .toLowerCase();
  return (
    COMPANY_DOCUMENT_EXTENSIONS.find((extension) =>
      normalized.endsWith(extension),
    ) || ""
  );
}

export function validateCompanyDocument(
  input: CompanyDocumentInput,
): { ok: true; extension: string } | { ok: false; error: string } {
  const extension = companyDocumentExtension(input.filename);
  if (!extension) {
    return {
      ok: false,
      error: "Sólo se permiten documentos PDF, Word o Excel",
    };
  }
  const mime = String(input.mimetype || "").toLowerCase();
  if (mime && !ALLOWED_MIMES.has(mime)) {
    return { ok: false, error: `MIME no permitido: ${mime}` };
  }
  const size = input.size ?? input.bytes.length;
  if (!size || size > COMPANY_DOCUMENT_MAX_BYTES) {
    return {
      ok: false,
      error: "El documento está vacío o supera el máximo de 25 MB",
    };
  }
  const bytes = input.bytes;
  if (extension === ".pdf") {
    if (!bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
      return { ok: false, error: "El contenido no corresponde a un PDF" };
    }
    return { ok: true, extension };
  }
  if (extension === ".doc" || extension === ".xls") {
    if (!bytes.subarray(0, OLE_SIGNATURE.length).equals(OLE_SIGNATURE)) {
      return {
        ok: false,
        error: "El contenido no corresponde a un documento Office legado",
      };
    }
    return { ok: true, extension };
  }
  if (!bytes.subarray(0, ZIP_SIGNATURE.length).equals(ZIP_SIGNATURE)) {
    return { ok: false, error: "El contenido no corresponde a Office OOXML" };
  }
  const hasContentTypes = bytes.includes(Buffer.from("[Content_Types].xml"));
  const expectedFolder = extension === ".docx" ? "word/" : "xl/";
  if (!hasContentTypes || !bytes.includes(Buffer.from(expectedFolder))) {
    return {
      ok: false,
      error: `El paquete no corresponde a ${extension === ".docx" ? "Word" : "Excel"}`,
    };
  }
  return { ok: true, extension };
}
