// Why a converter failed, read from its exit code and stderr (calibre-mcp #642): an encrypted file
// and a corrupt one need different next steps, and neither is worth retrying. The stderr lines are
// what pdftotext 26.11 and ebook-convert 9.19 print for the synthetic books in test/fixtures/books/.
import { describe, expect, it } from "vitest";
import { classifyConverterFailure } from "../../../src/domain/book-text/extraction-error.js";

describe("classifyConverterFailure", () => {
  it("reads pdftotext's password refusal as an encrypted file", () => {
    const stderr = "Command Line Error: Incorrect password\n";
    expect(classifyConverterFailure({ converter: "pdftotext", format: "pdf", exitCode: 1, stderr })).toEqual({
      code: "file_encrypted",
      retryable: false,
      format: "pdf",
    });
  });

  it("reads pdftotext's permission exit code (3) as an encrypted file", () => {
    expect(classifyConverterFailure({ converter: "pdftotext", format: "pdf", exitCode: 3, stderr: "" })).toEqual({
      code: "file_encrypted",
      retryable: false,
      format: "pdf",
    });
  });

  it("reads any other pdftotext open error as a corrupt file, keeping its last line", () => {
    const stderr = "Syntax Error: Invalid XRef entry 0\nSyntax Error: Couldn't find trailer dictionary\n";
    expect(classifyConverterFailure({ converter: "pdftotext", format: "pdf", exitCode: 1, stderr })).toEqual({
      code: "file_corrupted",
      retryable: false,
      format: "pdf",
      detail: "Syntax Error: Couldn't find trailer dictionary",
    });
  });

  it("reads Calibre's DRMError as an encrypted file", () => {
    const stderr =
      "Traceback (most recent call last):\n  ...\ncalibre.ebooks.DRMError: /var/folders/ab/T/x1/book.epub\n";
    expect(classifyConverterFailure({ converter: "ebook-convert", format: "epub", exitCode: 1, stderr })).toEqual({
      code: "file_encrypted",
      retryable: false,
      format: "epub",
    });
  });

  it.each([
    'File "calibre/utils/localunzip.py", line 353, in _extractall\nValueError: Not a ZIP file\n',
    "ValueError: Invalid ZIP file, local header is damaged\n",
    "zipfile.BadZipFile: File is not a zip file\n",
  ])("reads a broken zip from ebook-convert as a corrupt file: %j", (stderr) => {
    const failure = classifyConverterFailure({ converter: "ebook-convert", format: "epub", exitCode: 1, stderr });
    expect([failure.code, failure.retryable]).toEqual(["file_corrupted", false]);
  });

  it("reads any other ebook-convert failure as a failed extraction, without the temp path", () => {
    const stderr = "Traceback\nValueError: could not convert string to float: /private/tmp/calibre-mcp-x/in.epub\n";
    expect(classifyConverterFailure({ converter: "ebook-convert", format: "azw3", exitCode: 1, stderr })).toEqual({
      code: "extraction_failed",
      retryable: false,
      format: "azw3",
      detail: "ValueError: could not convert string to float: in.epub",
    });
  });

  it("names the exit code when stderr is empty", () => {
    expect(classifyConverterFailure({ converter: "ebook-convert", format: "mobi", exitCode: 2, stderr: "" })).toEqual({
      code: "extraction_failed",
      retryable: false,
      format: "mobi",
      detail: "ebook-convert exited with code 2",
    });
  });
});
