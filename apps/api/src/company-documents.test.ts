import { describe, expect, it } from "vitest";
import {
  COMPANY_DOCUMENT_MAX_BYTES,
  validateCompanyDocument,
} from "./services/companyDocuments.js";

const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);
const ooxml = (folder: string) =>
  Buffer.concat([
    Buffer.from([0x50, 0x4b, 0x03, 0x04]),
    Buffer.from(`[Content_Types].xml ${folder}document.xml`),
  ]);

describe("documentos de cotización de Empresa", () => {
  it.each([
    ["cotizacion.pdf", "application/pdf", Buffer.from("%PDF-1.7\n")],
    ["cotizacion.doc", "application/msword", OLE],
    ["cotizacion.xls", "application/vnd.ms-excel", OLE],
    [
      "cotizacion.docx",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ooxml("word/"),
    ],
    [
      "cotizacion.xlsx",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ooxml("xl/"),
    ],
  ])("acepte la firma real de %s", (filename, mimetype, bytes) => {
    expect(validateCompanyDocument({ filename, mimetype, bytes })).toEqual({
      ok: true,
      extension: filename.slice(filename.lastIndexOf(".")),
    });
  });

  it("rechaza extensiones, MIME, contenido y tamaño inválidos", () => {
    expect(
      validateCompanyDocument({
        filename: "malware.exe",
        mimetype: "application/octet-stream",
        bytes: Buffer.from("MZ"),
      }),
    ).toMatchObject({ ok: false });
    expect(
      validateCompanyDocument({
        filename: "cotizacion.pdf",
        mimetype: "text/plain",
        bytes: Buffer.from("%PDF-1.7"),
      }),
    ).toMatchObject({ ok: false });
    expect(
      validateCompanyDocument({
        filename: "cotizacion.pdf",
        mimetype: "application/pdf",
        bytes: Buffer.from("MZ executable"),
      }),
    ).toMatchObject({ ok: false });
    expect(
      validateCompanyDocument({
        filename: "cotizacion.docx",
        mimetype: "application/zip",
        bytes: ooxml("xl/"),
      }),
    ).toMatchObject({ ok: false });
    expect(
      validateCompanyDocument({
        filename: "cotizacion.pdf",
        mimetype: "application/pdf",
        bytes: Buffer.from("%PDF-"),
        size: COMPANY_DOCUMENT_MAX_BYTES + 1,
      }),
    ).toMatchObject({ ok: false });
  });
});
