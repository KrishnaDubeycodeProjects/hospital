package com.qdischarge.clinicqueue.mbmc.service;

import org.springframework.web.multipart.MultipartFile;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.zip.CRC32;
import java.util.zip.Deflater;

/**
 * Shared helpers for in-memory multipart adaptation (for JSON/seed uploads into DocumentStorageService)
 * and deterministic valid PDF / PNG generation for MBMC demo baseline documents.
 */
public final class MbmcSampleDocumentHelper {

    private MbmcSampleDocumentHelper() {}

    public static MultipartFile toMultipartFile(String name, String originalFilename, String contentType, byte[] bytes) {
        return new ByteArrayMultipartFile(name, originalFilename, contentType, bytes);
    }

    /**
     * Builds a standards-compliant multi-page PDF 1.4 document with exact xref offsets.
     */
    public static byte[] buildSamplePdfBytes(String heading, List<List<String>> pagesLines) {
        List<List<String>> pages = (pagesLines == null || pagesLines.isEmpty())
                ? List.of(List.of(heading))
                : pagesLines;

        List<byte[]> objects = new ArrayList<>();
        // 1: Catalog, 2: Pages, 3: Font (Helvetica)
        int pageCount = pages.size();
        StringBuilder kids = new StringBuilder();
        for (int i = 0; i < pageCount; i++) {
            int pageObjId = 4 + i * 2;
            if (i > 0) kids.append(' ');
            kids.append(pageObjId).append(" 0 R");
        }

        objects.add("<< /Type /Catalog /Pages 2 0 R >>".getBytes(StandardCharsets.US_ASCII));
        objects.add(("<< /Type /Pages /Kids [" + kids + "] /Count " + pageCount + " >>").getBytes(StandardCharsets.US_ASCII));
        objects.add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".getBytes(StandardCharsets.US_ASCII));

        for (int i = 0; i < pageCount; i++) {
            int pageObjId = 4 + i * 2;
            int contentObjId = pageObjId + 1;
            String pageDict = "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] " +
                    "/Resources << /Font << /F1 3 0 R >> >> /Contents " + contentObjId + " 0 R >>";
            objects.add(pageDict.getBytes(StandardCharsets.US_ASCII));

            StringBuilder stream = new StringBuilder();
            stream.append("BT\n/F1 16 Tf\n54 736 Td\n(")
                    .append(escapePdfText(heading))
                    .append(") Tj\n");
            stream.append("/F1 10 Tf\n0 -20 Td\n(Page ")
                    .append(i + 1).append(" of ").append(pageCount)
                    .append(" - MBMC Public Health Administrative Record) Tj\n");
            stream.append("/F1 11 Tf\n0 -24 Td\n");
            for (String line : pages.get(i)) {
                stream.append("(").append(escapePdfText(line)).append(") Tj\n0 -18 Td\n");
            }
            stream.append("ET\n");
            byte[] streamBytes = stream.toString().getBytes(StandardCharsets.US_ASCII);
            String contentObj = "<< /Length " + streamBytes.length + " >>\nstream\n" +
                    new String(streamBytes, StandardCharsets.US_ASCII) + "endstream";
            objects.add(contentObj.getBytes(StandardCharsets.US_ASCII));
        }

        ByteArrayOutputStream out = new ByteArrayOutputStream();
        writeAscii(out, "%PDF-1.4\n");
        List<Integer> offsets = new ArrayList<>();
        for (int i = 0; i < objects.size(); i++) {
            offsets.add(out.size());
            writeAscii(out, (i + 1) + " 0 obj\n");
            out.writeBytes(objects.get(i));
            writeAscii(out, "\nendobj\n");
        }
        int xrefPos = out.size();
        writeAscii(out, "xref\n0 " + (objects.size() + 1) + "\n");
        writeAscii(out, "0000000000 65535 f \n");
        for (int off : offsets) {
            writeAscii(out, String.format("%010d 00000 n \n", off));
        }
        writeAscii(out, "trailer\n<< /Size " + (objects.size() + 1) + " /Root 1 0 R >>\nstartxref\n" + xrefPos + "\n%%EOF\n");
        return out.toByteArray();
    }

    /**
     * Builds a pure-Java 24-bit RGB PNG without AWT/fontconfig dependencies so it works in headless Lambda and CI.
     */
    public static byte[] buildSamplePngBytes(int width, int height) {
        int w = Math.max(64, width);
        int h = Math.max(64, height);
        byte[] raw = new byte[h * (1 + w * 3)];

        for (int y = 0; y < h; y++) {
            int rowStart = y * (1 + w * 3);
            raw[rowStart] = 0; // filter None
            for (int x = 0; x < w; x++) {
                int idx = rowStart + 1 + x * 3;
                int r = 248, g = 250, b = 252; // #F8FAFC background
                if (y < 52) {
                    // Header band: MBMC Healthcare Teal #0F766E
                    r = 15; g = 118; b = 110;
                } else if (x < 16 || x >= w - 16 || y >= h - 16) {
                    // Outer clean card margin
                    r = 241; g = 245; b = 249;
                } else if (x == 16 || x == w - 17 || y == 52 || y == h - 17) {
                    // Border #CBD5E1
                    r = 203; g = 213; b = 225;
                } else if (y >= 72 && y <= 122 && x >= 36 && x <= 146) {
                    // Emerald status block
                    r = 16; g = 185; b = 129;
                } else if (y >= 72 && y <= 122 && x >= 166 && x <= 276) {
                    // Sky status block
                    r = 2; g = 132; b = 199;
                } else if (y >= 72 && y <= 122 && x >= 296 && x <= w - 36) {
                    // Amber status block
                    r = 245; g = 158; b = 11;
                } else if ((y >= 148 && y <= 162 && x >= 36 && x <= w - 56)
                        || (y >= 178 && y <= 192 && x >= 36 && x <= w - 110)
                        || (y >= 208 && y <= 222 && x >= 36 && x <= w - 80)) {
                    // Clean visual bar rows
                    r = 203; g = 213; b = 225;
                }
                raw[idx] = (byte) r;
                raw[idx + 1] = (byte) g;
                raw[idx + 2] = (byte) b;
            }
        }

        byte[] compressed = deflate(raw);
        ByteArrayOutputStream png = new ByteArrayOutputStream();
        png.writeBytes(new byte[]{(byte) 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A});
        ByteArrayOutputStream ihdr = new ByteArrayOutputStream();
        writeInt(ihdr, w);
        writeInt(ihdr, h);
        ihdr.write(8); // bit depth
        ihdr.write(2); // RGB color type
        ihdr.write(0); // compression
        ihdr.write(0); // filter
        ihdr.write(0); // interlace
        writeChunk(png, "IHDR", ihdr.toByteArray());
        writeChunk(png, "IDAT", compressed);
        writeChunk(png, "IEND", new byte[0]);
        return png.toByteArray();
    }

    private static byte[] deflate(byte[] input) {
        Deflater deflater = new Deflater(Deflater.DEFAULT_COMPRESSION);
        deflater.setInput(input);
        deflater.finish();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        while (!deflater.finished()) {
            int n = deflater.deflate(buf);
            out.write(buf, 0, n);
        }
        deflater.end();
        return out.toByteArray();
    }

    private static void writeChunk(ByteArrayOutputStream out, String type, byte[] data) {
        writeInt(out, data.length);
        byte[] typeBytes = type.getBytes(StandardCharsets.US_ASCII);
        out.writeBytes(typeBytes);
        out.writeBytes(data);
        CRC32 crc = new CRC32();
        crc.update(typeBytes);
        crc.update(data);
        writeInt(out, (int) crc.getValue());
    }

    private static void writeInt(ByteArrayOutputStream out, int v) {
        out.write((v >>> 24) & 0xFF);
        out.write((v >>> 16) & 0xFF);
        out.write((v >>> 8) & 0xFF);
        out.write(v & 0xFF);
    }

    private static void writeAscii(ByteArrayOutputStream out, String s) {
        out.writeBytes(s.getBytes(StandardCharsets.US_ASCII));
    }

    private static String escapePdfText(String s) {
        if (s == null) return "";
        return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)");
    }

    private static final class ByteArrayMultipartFile implements MultipartFile {
        private final String name;
        private final String originalFilename;
        private final String contentType;
        private final byte[] bytes;

        ByteArrayMultipartFile(String name, String originalFilename, String contentType, byte[] bytes) {
            this.name = name;
            this.originalFilename = originalFilename;
            this.contentType = contentType;
            this.bytes = bytes != null ? bytes : new byte[0];
        }

        @Override public String getName() { return name; }
        @Override public String getOriginalFilename() { return originalFilename; }
        @Override public String getContentType() { return contentType; }
        @Override public boolean isEmpty() { return bytes.length == 0; }
        @Override public long getSize() { return bytes.length; }
        @Override public byte[] getBytes() { return bytes; }
        @Override public InputStream getInputStream() { return new ByteArrayInputStream(bytes); }
        @Override public void transferTo(File dest) throws IOException {
            Files.write(dest.toPath(), bytes);
        }
    }
}
