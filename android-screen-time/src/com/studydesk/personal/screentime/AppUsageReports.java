package com.studydesk.personal.screentime;

import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.regex.Pattern;

final class AppUsageReports {
    private static final int MAX_ROWS = 500;
    private static final int MAX_LABEL_BYTES = 120;
    private static final Pattern PACKAGE = Pattern.compile("[A-Za-z_$][A-Za-z0-9_$]*(?:\\.[A-Za-z_$][A-Za-z0-9_$]*)*");

    private AppUsageReports() {}

    static String encodeRows(List<AppUsageReader.Row> rows, int maxBytes) {
        List<AppUsageReader.Row> sorted = new ArrayList<>(rows);
        sorted.sort(Comparator.<AppUsageReader.Row>comparingInt(row -> row.seconds).reversed()
                .thenComparing(row -> row.packageName));
        StringBuilder json = new StringBuilder("[");
        int jsonBytes = 2;
        int count = 0;
        for (AppUsageReader.Row row : sorted) {
            if (row.seconds < 1 || row.seconds > 90_000 || row.packageName.length() > 255
                    || !PACKAGE.matcher(row.packageName).matches()) continue;
            String label = cleanLabel(row.label);
            if (label.isEmpty()) label = cleanLabel(row.packageName);
            String record = "{\"package\":\"" + row.packageName + "\",\"label\":\""
                    + label.replace("\\", "\\\\").replace("\"", "\\\"") + "\",\"seconds\":" + row.seconds + "}";
            int recordSize = record.getBytes(StandardCharsets.UTF_8).length + (count == 0 ? 0 : 1);
            if (jsonBytes + recordSize > maxBytes) break;
            if (count > 0) json.append(',');
            json.append(record);
            jsonBytes += recordSize;
            if (++count == MAX_ROWS) break;
        }
        if (count == 0 && !rows.isEmpty()) return null;

        return json.append(']').toString();
    }

    static String cleanLabel(String label) {
        String normalized = Normalizer.normalize(label, Normalizer.Form.NFC);
        StringBuilder clean = new StringBuilder();
        int used = 0;
        for (int offset = 0; offset < normalized.length();) {
            int point = normalized.codePointAt(offset);
            offset += Character.charCount(point);
            int type = Character.getType(point);
            if (type == Character.FORMAT || type == Character.SURROGATE) continue;
            if (Character.isISOControl(point) || Character.isWhitespace(point) || Character.isSpaceChar(point)) {
                if (clean.length() == 0 || clean.charAt(clean.length() - 1) == ' ') continue;
                point = ' ';
            }
            int length = new String(Character.toChars(point)).getBytes(StandardCharsets.UTF_8).length;
            if (used + length > MAX_LABEL_BYTES) break;
            clean.appendCodePoint(point);
            used += length;
        }
        return clean.toString().trim();
    }
}
