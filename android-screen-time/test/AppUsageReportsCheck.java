package com.studydesk.personal.screentime;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

public final class AppUsageReportsCheck {
    private static final int MAX_REPORT_BYTES = 191 * 1024;

    public static void main(String[] args) {
        require(AppUsageReports.encodeRows(Collections.emptyList(), MAX_REPORT_BYTES).equals("[]"), "observed empty day");
        require(AppUsageReports.encodeRows(Collections.singletonList(new AppUsageReader.Row("invalid-package", "Reader", 1)),
                MAX_REPORT_BYTES)
                == null, "invalid rows cannot turn a nonempty day into an empty day");
        List<AppUsageReader.Row> sample = Arrays.asList(
                new AppUsageReader.Row("android", " \u3000\tCafe\u0301\u2028 ", 75),
                new AppUsageReader.Row("com.example.read", " 阅读\"\\器\u0007 ", 125),
                new AppUsageReader.Row("com.example.emoji", repeat("🙂", 31), 30),
                new AppUsageReader.Row("com.example.fallback", "\u0000\u2028", 15),
                new AppUsageReader.Row("com.example.outside", "Invalid seconds", 90_001),
                new AppUsageReader.Row("com.example.zero", "Zero seconds", 0));
        String encoded = AppUsageReports.encodeRows(sample, MAX_REPORT_BYTES);
        require(encoded.equals("[{\"package\":\"com.example.read\",\"label\":\"阅读\\\"\\\\器\",\"seconds\":125},"
                + "{\"package\":\"android\",\"label\":\"Café\",\"seconds\":75},"
                + "{\"package\":\"com.example.emoji\",\"label\":\"" + repeat("🙂", 30) + "\",\"seconds\":30},"
                + "{\"package\":\"com.example.fallback\",\"label\":\"com.example.fallback\",\"seconds\":15}]"),
                "UTF-8 payload, normalized labels, and highest usage first");

        List<AppUsageReader.Row> many = new ArrayList<>();
        List<AppUsageReader.Row> large = new ArrayList<>();
        for (int index = 1; index <= 501; index++) {
            many.add(new AppUsageReader.Row("com.example.app" + index, "Reader", index));
            large.add(new AppUsageReader.Row("com.example." + repeat("a", 240) + index,
                    repeat("\\", 120), index));
        }
        String manyRows = AppUsageReports.encodeRows(many, MAX_REPORT_BYTES);
        require(countRows(manyRows) == 500 && !manyRows.contains("com.example.app1\""), "maximum 500 rows");
        String largeRows = AppUsageReports.encodeRows(large, MAX_REPORT_BYTES);
        require(countRows(largeRows) < 500 && largeRows.getBytes(StandardCharsets.UTF_8).length <= MAX_REPORT_BYTES,
                "JSON byte cap accounts for escaped label characters");
        require(AppUsageReports.cleanLabel(repeat("🙂", 31)).equals(repeat("🙂", 30)), "device name byte cap");
        System.out.println("Verified application report encoding, privacy boundaries, and report size bounds.");
    }

    private static int countRows(String json) {
        return json.split("\"package\":", -1).length - 1;
    }

    private static String repeat(String value, int count) {
        return String.join("", Collections.nCopies(count, value));
    }

    private static void require(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }
}
