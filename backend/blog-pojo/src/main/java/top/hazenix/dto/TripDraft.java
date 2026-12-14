package top.hazenix.dto;

import java.util.List;

public record TripDraft(
        String title,
        String start,
        String end,
        String cover,
        List<Day> days,
        List<Leg> legs
) {
    public TripDraft {
        days = days == null ? List.of() : days;
        legs = legs == null ? List.of() : legs;
    }

    public record Day(String id, String date, List<Stop> stops) {
        public Day {
            stops = stops == null ? List.of() : stops;
        }
    }

    public record Stop(
            String id, String name, List<Double> coordinates, String time, String note, List<String> photos
    ) {
        public Stop {
            photos = photos == null ? List.of() : photos;
        }
    }

    public record Leg(String from, String to, String mode, List<List<Double>> path, boolean approximate) {
        public Leg {
            path = path == null || path.isEmpty() ? null : path;
            approximate = approximate || path == null;
        }
    }
}
