package top.hazenix.controller.user;

import com.fasterxml.jackson.databind.node.ObjectNode;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import top.hazenix.result.Result;
import top.hazenix.service.TripService;
import top.hazenix.service.TripService.PublishedSummary;

import java.util.List;

@RestController
@RequestMapping("/user/trips")
@RequiredArgsConstructor
public class TripController {
    private final TripService tripService;

    @GetMapping
    public Result<List<PublishedSummary>> list() {
        return Result.success(tripService.listPublished());
    }

    @GetMapping("/{slug}")
    public Result<ObjectNode> detail(@PathVariable String slug) {
        return Result.success(tripService.getPublished(slug));
    }
}
