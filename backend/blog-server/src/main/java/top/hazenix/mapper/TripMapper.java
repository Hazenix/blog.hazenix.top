package top.hazenix.mapper;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import top.hazenix.entity.Trip;
import top.hazenix.vo.TripSummaryVO;

import java.util.List;

@Mapper
public interface TripMapper {
    List<TripSummaryVO> listDrafts();

    Trip findById(Long id);

    void insert(Trip trip);

    int saveDraft(@Param("id") Long id, @Param("version") long version,
                  @Param("slug") String slug, @Param("payload") String payload);

    int publish(@Param("id") Long id, @Param("version") long version);

    int unpublish(@Param("id") Long id, @Param("version") long version);

    List<TripSummaryVO> listPublished();

    String findPublishedPayload(String slug);
}
