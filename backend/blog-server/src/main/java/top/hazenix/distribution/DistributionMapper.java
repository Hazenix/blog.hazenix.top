package top.hazenix.distribution;

import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.util.List;

@Mapper
public interface DistributionMapper {
    @Select("SELECT intro_template, platform_rules FROM article_distribution_config WHERE id = 1")
    DistributionConfig getConfig();

    @Update("UPDATE article_distribution_config SET intro_template = #{introTemplate}, " +
            "platform_rules = #{platformRules}, updated_at = CURRENT_TIMESTAMP WHERE id = 1")
    int updateConfig(DistributionConfig config);

    @Select("SELECT article_id, platform, state, remote_id, remote_url, cover_status, message, updated_at " +
            "FROM article_distribution WHERE article_id = #{articleId} ORDER BY platform")
    List<DistributionRecord> listByArticle(Long articleId);

    @Insert("INSERT INTO article_distribution (article_id, platform, payload, state) " +
            "VALUES (#{articleId}, #{platform}, #{payload}, 'queued') " +
            "ON CONFLICT (article_id, platform) DO UPDATE SET payload = EXCLUDED.payload, " +
            "state = 'queued', message = NULL, cover_status = NULL, updated_at = CURRENT_TIMESTAMP " +
            "WHERE article_distribution.state NOT IN ('queued', 'running', 'chrome')")
    int queue(@Param("articleId") Long articleId,
              @Param("platform") String platform,
              @Param("payload") String payload);

    // 本机编辑器可能已自动存稿。超时只允许核对，不能被服务器的队列再次领取。
    @Select("INSERT INTO article_distribution (article_id, platform, payload, state) " +
            "VALUES (#{articleId}, #{platform}, #{payload}, 'chrome') " +
            "ON CONFLICT (article_id, platform) DO UPDATE SET payload = EXCLUDED.payload, " +
            "state = 'chrome', message = NULL, cover_status = NULL, updated_at = CURRENT_TIMESTAMP " +
            "WHERE article_distribution.state NOT IN ('queued', 'running', 'chrome') " +
            "RETURNING article_id, platform, remote_id")
    DistributionRecord beginChrome(@Param("articleId") Long articleId, @Param("platform") String platform,
                                   @Param("payload") String payload);

    @Update("UPDATE article_distribution SET state = #{result.state}, message = #{result.message}, " +
            "remote_id = COALESCE(#{result.remoteId}, remote_id), remote_url = COALESCE(#{result.remoteUrl}, remote_url), " +
            "cover_status = CASE WHEN payload::jsonb->'article'->>'cover' <> '' THEN 'unsupported' ELSE 'none' END, " +
            "updated_at = CURRENT_TIMESTAMP WHERE article_id = #{result.articleId} AND platform = #{result.platform} " +
            "AND state = 'chrome' AND payload::jsonb->>'chromeTask' = #{taskId} " +
            "AND (remote_id IS NULL OR remote_id = COALESCE(#{result.remoteId}, remote_id))")
    int finishChrome(@Param("result") DistributionRecord result, @Param("taskId") String taskId);

    @Update("UPDATE article_distribution SET state = 'pending', message = '本机未返回保存结果，请核对平台草稿箱', " +
            "updated_at = CURRENT_TIMESTAMP WHERE state = 'chrome' AND updated_at < CURRENT_TIMESTAMP - INTERVAL '6 minutes'")
    int expireChrome();

    @Select("WITH selected AS (SELECT article_id, platform FROM article_distribution " +
            "WHERE state = 'queued' ORDER BY updated_at FOR UPDATE SKIP LOCKED LIMIT 1) " +
            "UPDATE article_distribution AS task SET state = 'running', updated_at = CURRENT_TIMESTAMP " +
            "FROM selected WHERE task.article_id = selected.article_id AND task.platform = selected.platform " +
            "RETURNING task.article_id, task.platform, task.payload, task.state, task.remote_id, task.remote_url")
    DistributionRecord claimNext();

    @Update("UPDATE article_distribution SET state = #{state}, remote_id = COALESCE(#{remoteId}, remote_id), " +
            "remote_url = COALESCE(#{remoteUrl}, remote_url), cover_status = #{coverStatus}, " +
            "message = #{message}, updated_at = CURRENT_TIMESTAMP " +
            "WHERE article_id = #{articleId} AND platform = #{platform} AND state = 'running'")
    int complete(DistributionRecord record);

    @Update("UPDATE article_distribution SET state = 'queued', message = '服务重启后继续分发', " +
            "updated_at = CURRENT_TIMESTAMP WHERE state = 'running' " +
            "AND updated_at < CURRENT_TIMESTAMP - INTERVAL '15 minutes'")
    int recoverStale();
}
