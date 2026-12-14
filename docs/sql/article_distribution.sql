-- PostgreSQL：文章跨平台分发配置与每篇文章在各平台的当前状态。
CREATE TABLE IF NOT EXISTS article_distribution_config (
    id SMALLINT PRIMARY KEY CHECK (id = 1),
    intro_template TEXT NOT NULL,
    platform_rules TEXT NOT NULL DEFAULT '{}',
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO article_distribution_config (id, intro_template)
VALUES (1, '本文首发于[我的博客]({articleUrl})')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS article_distribution (
    article_id BIGINT NOT NULL,
    platform VARCHAR(16) NOT NULL,
    payload TEXT NOT NULL,
    state VARCHAR(20) NOT NULL,
    remote_id VARCHAR(255),
    remote_url TEXT,
    cover_status VARCHAR(20),
    message TEXT,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (article_id, platform),
    CONSTRAINT article_distribution_platform CHECK (platform IN ('csdn', 'zhihu', 'juejin', 'aliyun', 'weixin'))
);

CREATE INDEX IF NOT EXISTS idx_article_distribution_queue
    ON article_distribution (updated_at) WHERE state = 'queued';
