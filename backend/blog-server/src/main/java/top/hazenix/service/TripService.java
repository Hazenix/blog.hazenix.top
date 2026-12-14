package top.hazenix.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.github.pagehelper.PageHelper;
import com.github.pagehelper.PageInfo;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import top.hazenix.dto.TripDraft;
import top.hazenix.entity.Trip;
import top.hazenix.mapper.TripMapper;
import top.hazenix.result.PageResult;
import top.hazenix.vo.TripSummaryVO;

import java.net.URI;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

@Service
@RequiredArgsConstructor
public class TripService {
    private static final Pattern SLUG = Pattern.compile("[a-z0-9]+(?:-[a-z0-9]+)*");
    private static final Pattern IDENTIFIER = Pattern.compile("[A-Za-z0-9_-]{1,100}");
    private static final Pattern DATE = Pattern.compile("[0-9]{4}-[0-9]{2}-[0-9]{2}");
    private static final Pattern TIME = Pattern.compile("(?:[01][0-9]|2[0-3]):[0-5][0-9]");
    private static final Set<String> MODES = Set.of("walk", "drive", "taxi", "transit", "train", "flight", "bike", "ferry");

    private final TripMapper tripMapper;
    private final ObjectMapper objectMapper;

    public PageResult listDrafts(int page, int pageSize) {
        PageHelper.startPage(Math.max(1, page), Math.min(100, Math.max(1, pageSize)));
        PageInfo<TripSummaryVO> trips = new PageInfo<>(tripMapper.listDrafts());
        return new PageResult(trips.getTotal(), trips.getList());
    }

    public AdminTrip getDraft(Long id) {
        return adminTrip(requireTrip(id));
    }

    @Transactional
    public AdminTrip createDraft(String slug, TripDraft draft) {
        validateSlug(slug);
        validateDraft(draft, false);
        Trip trip = new Trip();
        trip.setSlug(slug);
        trip.setDraftPayload(writeDraft(draft));
        try {
            tripMapper.insert(trip);
        } catch (DuplicateKeyException error) {
            throw new RequestException(HttpStatus.CONFLICT, "分享链接标识已存在");
        }
        return getDraft(trip.getId());
    }

    @Transactional
    public AdminTrip saveDraft(Long id, String slug, long version, TripDraft draft) {
        Trip current = requireVersion(id, version);
        validateSlug(slug);
        if (current.isEverPublished() && !current.getSlug().equals(slug)) {
            throw invalid("发布过的旅程不能修改分享链接标识");
        }
        validateDraft(draft, false);
        int saved;
        try {
            saved = tripMapper.saveDraft(id, version, slug, writeDraft(draft));
        } catch (DuplicateKeyException error) {
            throw new RequestException(HttpStatus.CONFLICT, "分享链接标识已存在");
        }
        requireUpdated(saved);
        return getDraft(id);
    }

    @Transactional
    public AdminTrip publish(Long id, long version) {
        Trip current = requireVersion(id, version);
        validateDraft(readDraft(current.getDraftPayload()), true);
        requireUpdated(tripMapper.publish(id, version));
        return getDraft(id);
    }

    @Transactional
    public AdminTrip unpublish(Long id, long version) {
        requireVersion(id, version);
        requireUpdated(tripMapper.unpublish(id, version));
        return getDraft(id);
    }

    public List<PublishedSummary> listPublished() {
        return tripMapper.listPublished().stream()
                .map(trip -> new PublishedSummary(trip.getSlug(), trip.getTitle(), trip.getStart(),
                        trip.getEnd(), trip.getCover(), trip.getStopCount()))
                .toList();
    }

    public ObjectNode getPublished(String slug) {
        String payload = tripMapper.findPublishedPayload(slug);
        if (payload == null) {
            throw missing();
        }
        try {
            ObjectNode trip = objectMapper.readValue(payload, ObjectNode.class);
            return trip.put("slug", slug);
        } catch (JsonProcessingException error) {
            throw new IllegalStateException("Invalid stored trip payload", error);
        }
    }

    private Trip requireTrip(Long id) {
        Trip current = tripMapper.findById(id);
        if (current == null) {
            throw missing();
        }
        return current;
    }

    private Trip requireVersion(Long id, long version) {
        Trip trip = requireTrip(id);
        if (trip.getVersion() != version) {
            throw versionConflict();
        }
        return trip;
    }

    private void requireUpdated(int count) {
        if (count != 1) {
            throw versionConflict();
        }
    }

    private RequestException versionConflict() {
        return new RequestException(HttpStatus.CONFLICT, "旅程已在别处更新，请重新加载后再操作");
    }

    private AdminTrip adminTrip(Trip row) {
        return new AdminTrip(row.getId(), row.getSlug(), row.getVersion(), row.isHasPublished(),
                row.isHasDraftChanges(), row.isEverPublished(), row.getUpdatedAt().toInstant().toString(),
                readDraft(row.getDraftPayload()));
    }

    private String writeDraft(TripDraft draft) {
        try {
            return objectMapper.writeValueAsString(draft);
        } catch (JsonProcessingException error) {
            throw new IllegalStateException("Could not serialize trip draft", error);
        }
    }

    private TripDraft readDraft(String json) {
        try {
            return objectMapper.readValue(json, TripDraft.class);
        } catch (JsonProcessingException error) {
            throw new IllegalStateException("Invalid stored trip draft", error);
        }
    }

    private void validateSlug(String slug) {
        if (slug == null || slug.length() > 80 || !SLUG.matcher(slug).matches()) {
            throw invalid("分享链接标识须为小写英文、数字和分隔用的连字符，最多 80 个字符");
        }
    }

    /**
     * 草稿可留空，但已填写的坐标、标识和路线必须可读。发布前再检查完整性。
     */
    private void validateDraft(TripDraft draft, boolean publishing) {
        if (draft == null) {
            throw invalid("缺少行程内容");
        }
        if (publishing && isBlank(draft.title())) {
            throw invalid("请填写旅程标题");
        }
        if (!isBlank(draft.cover())) {
            validateImageUrl(draft.cover());
        }
        LocalDate start = date(draft.start(), publishing, "出发日期");
        LocalDate end = date(draft.end(), publishing, "结束日期");
        if (publishing && end.isBefore(start)) {
            throw invalid("结束日期不能早于出发日期");
        }

        Set<String> dayIds = new HashSet<>();
        Map<String, Integer> stopOrder = new HashMap<>();
        LocalDate previousDay = null;
        for (TripDraft.Day day : draft.days()) {
            if (day == null || !isIdentifier(day.id()) || !dayIds.add(day.id())) {
                throw invalid("每天需要唯一标识");
            }
            LocalDate dayDate = date(day.date(), publishing, "行程日期");
            if (publishing && (dayDate.isBefore(start) || dayDate.isAfter(end)
                    || (previousDay != null && !dayDate.isAfter(previousDay)))) {
                throw invalid("行程日期须在起止日期内并按时间顺序排列");
            }
            previousDay = dayDate;
            if (publishing && day.stops().isEmpty()) {
                throw invalid("请为 " + dayDate + " 至少填写一个站点");
            }
            for (TripDraft.Stop stop : day.stops()) {
                if (stop == null || !isIdentifier(stop.id()) || stopOrder.putIfAbsent(stop.id(), stopOrder.size()) != null) {
                    throw invalid("每个站点需要唯一标识");
                }
                if (publishing && isBlank(stop.name())) {
                    throw invalid("请填写所有站点的名称");
                }
                if ((stop.coordinates() != null || publishing) && !isCoordinate(stop.coordinates())) {
                    throw invalid("站点需要有效的经纬度 [经度, 纬度]");
                }
                if (!isBlank(stop.time()) && !TIME.matcher(stop.time()).matches()) {
                    throw invalid("站点时间请使用 HH:mm 格式");
                }
                for (String photo : stop.photos()) {
                    validateImageUrl(photo);
                }
            }
        }
        if (publishing && stopOrder.isEmpty()) {
            throw invalid("请至少添加一个站点");
        }

        Set<String> departures = new HashSet<>();
        for (TripDraft.Leg leg : draft.legs()) {
            if (leg == null || leg.mode() == null || !MODES.contains(leg.mode())) {
                throw invalid("请选择有效的交通方式");
            }
            Integer from = stopOrder.get(leg.from());
            Integer to = stopOrder.get(leg.to());
            if (from == null || to == null || to != from + 1 || !departures.add(leg.from())) {
                throw invalid("路段须连接相邻站点，每段只能设置一次");
            }
            if (leg.path() != null && (leg.path().size() < 2 || !leg.path().stream().allMatch(this::isCoordinate))) {
                throw invalid("路线至少需要两个有效的经纬度坐标");
            }
        }
    }

    private LocalDate date(String value, boolean required, String label) {
        if (isBlank(value) && !required) {
            return null;
        }
        if (value == null || !DATE.matcher(value).matches()) {
            throw invalid(label + "请使用 YYYY-MM-DD 格式");
        }
        try {
            return LocalDate.parse(value);
        } catch (DateTimeParseException error) {
            throw invalid(label + "无效");
        }
    }

    private void validateImageUrl(String value) {
        if (!isBlank(value)) {
            try {
                URI uri = URI.create(value);
                if (("https".equalsIgnoreCase(uri.getScheme()) && uri.getHost() != null && uri.getUserInfo() == null)
                        || (value.startsWith("/") && !value.startsWith("//") && uri.getRawAuthority() == null)) {
                    return;
                }
            } catch (IllegalArgumentException ignored) {
                // 路径格式不合法时返回同一个表单错误。
            }
        }
        throw invalid("照片地址须为 HTTPS 链接或本站绝对路径");
    }

    private boolean isCoordinate(List<Double> coordinate) {
        if (coordinate == null || coordinate.size() != 2) {
            return false;
        }
        Double longitude = coordinate.get(0);
        Double latitude = coordinate.get(1);
        return longitude != null && latitude != null
                && Math.abs(longitude) <= 180 && Math.abs(latitude) <= 90;
    }

    private boolean isIdentifier(String value) {
        return value != null && IDENTIFIER.matcher(value).matches();
    }

    private boolean isBlank(String value) {
        return value == null || value.isBlank();
    }

    private RequestException invalid(String message) {
        return new RequestException(HttpStatus.BAD_REQUEST, message);
    }

    private RequestException missing() {
        return new RequestException(HttpStatus.NOT_FOUND, "旅程不存在");
    }

    public record AdminTrip(Long id, String slug, long version, boolean hasPublished, boolean hasDraftChanges,
                            boolean slugLocked, String updatedAt, TripDraft draft) {
    }

    public record PublishedSummary(String slug, String title, String start, String end, String cover, int stopCount) {
    }

    public static class RequestException extends RuntimeException {
        private final HttpStatus status;

        public RequestException(HttpStatus status, String message) {
            super(message);
            this.status = status;
        }

        public HttpStatus getStatus() {
            return status;
        }
    }
}
