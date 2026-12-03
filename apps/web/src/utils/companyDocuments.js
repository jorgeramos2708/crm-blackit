export const COMPANY_DOCUMENT_ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx";
export const COMPANY_DOCUMENT_MAX_BYTES = 25 * 1024 * 1024;
const EXTENSIONS = [".pdf", ".doc", ".docx", ".xls", ".xlsx"];

export function companyDocumentExtension(filename) {
  const normalized = String(filename || "")
    .trim()
    .toLowerCase();
  return EXTENSIONS.find((extension) => normalized.endsWith(extension)) || "";
}

export function isCompanyDocumentFile(file) {
  return (
    companyDocumentExtension(file?.name) &&
    Number(file?.size) > 0 &&
    Number(file?.size) <= COMPANY_DOCUMENT_MAX_BYTES
  );
}

export function isCompanyDocumentRecord(file) {
  return Boolean(companyDocumentExtension(file?.nombre));
}

export function sortCompanyDocuments(files) {
  return [...files].sort((a, b) =>
    String(b.createdAt || b.created_at || "").localeCompare(
      String(a.createdAt || a.created_at || ""),
    ),
  );
}

export function formatCompanyDocumentDate(value) {
  if (!value) return "Sin fecha";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Sin fecha"
    : date.toLocaleString("es-MX", {
        dateStyle: "medium",
        timeStyle: "short",
      });
}

export function formatCompanyDocumentSize(bytes) {
  const size = Number(bytes || 0);
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}
