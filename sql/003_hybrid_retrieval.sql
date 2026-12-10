CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

ALTER TABLE eval_benchmarks ADD COLUMN IF NOT EXISTS expected_sku_codes jsonb;
ALTER TABLE eval_benchmarks ADD COLUMN IF NOT EXISTS baseline_result jsonb;
ALTER TABLE eval_benchmarks ADD COLUMN IF NOT EXISTS hybrid_result jsonb;

CREATE OR REPLACE FUNCTION quote_sku_document(code text, label text, kind text, volts integer, amps numeric, ip text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT lower(normalize(code || ' ' || label || ' ' || kind || ' ' || volts || 'v ' || trim_scale(amps) || 'a ' || ip, NFKC));
$$;

-- 确定性的 128 维字符 n-gram 哈希向量：支持中文和型号，无外部 embedding 服务。
CREATE OR REPLACE FUNCTION quote_sku_vector(document text)
RETURNS vector LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  WITH normalized AS (SELECT regexp_replace(left(lower(normalize(document, NFKC)), 512), '[[:space:][:punct:]]+', '', 'g') AS body),
  grams AS (SELECT substring(body FROM pos FOR width) AS token FROM normalized
    CROSS JOIN (VALUES (2), (3)) AS widths(width)
    CROSS JOIN LATERAL generate_series(1, char_length(body) - width + 1) AS positions(pos)),
  counts AS (SELECT (('x' || substr(md5(token), 1, 4))::bit(16)::integer % 128) AS bucket, count(*) AS weight FROM grams GROUP BY 1)
  SELECT array_agg(CASE WHEN slots.bucket = 0 AND NOT EXISTS (SELECT FROM counts) THEN 1 ELSE sqrt(coalesce(counts.weight, 0)::real) END ORDER BY slots.bucket)::vector(128)
  FROM generate_series(0, 127) AS slots(bucket) LEFT JOIN counts USING (bucket);
$$;

CREATE INDEX IF NOT EXISTS quote_catalog_category_idx ON product_catalog (category);
CREATE INDEX IF NOT EXISTS quote_catalog_trgm_idx ON product_catalog USING gin
  (quote_sku_document(sku_code, name, category, rated_voltage, rated_current, protection_level) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS quote_catalog_fts_idx ON product_catalog USING gin
  (to_tsvector('simple', quote_sku_document(sku_code, name, category, rated_voltage, rated_current, protection_level)));

-- 每批最多 50 行，同品类余弦精确扫描；小目录不用 HNSW，避免常驻内存与过滤漏召回。
CREATE OR REPLACE FUNCTION quote_hybrid_skus(input jsonb)
RETURNS TABLE (line_no integer, sku_id uuid, rrf_score double precision)
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  WITH requests AS MATERIALIZED (
    SELECT req.line_no, req.category, lower(normalize(left(req.query_text, 512), NFKC)) AS query_text,
      quote_sku_vector(req.query_text) AS embedding
    FROM jsonb_to_recordset(input) AS req(line_no integer, category text, query_text text)
  ), docs AS MATERIALIZED (
    SELECT id, category, quote_sku_vector(quote_sku_document(sku_code, name, category, rated_voltage, rated_current, protection_level)) AS embedding
    FROM product_catalog WHERE category IN (SELECT category FROM requests)
  ), lexical AS (
    SELECT req.line_no, hit.id, row_number() OVER (PARTITION BY req.line_no ORDER BY hit.relevance DESC, hit.id) AS rank
    FROM requests req CROSS JOIN LATERAL (
      SELECT product.id, ts_rank(to_tsvector('simple', doc.body), query.terms) + word_similarity(req.query_text, doc.body) AS relevance
      FROM product_catalog product
      CROSS JOIN LATERAL (SELECT quote_sku_document(product.sku_code, product.name, product.category, product.rated_voltage, product.rated_current, product.protection_level) AS body) doc
      CROSS JOIN LATERAL (SELECT plainto_tsquery('simple', req.query_text) AS terms) query
      WHERE product.category = req.category AND (to_tsvector('simple', doc.body) @@ query.terms OR req.query_text <% doc.body OR req.query_text % doc.body)
      ORDER BY relevance DESC, product.id LIMIT 20
    ) hit
  ), semantic AS (
    SELECT req.line_no, hit.id, row_number() OVER (PARTITION BY req.line_no ORDER BY hit.distance, hit.id) AS rank
    FROM requests req CROSS JOIN LATERAL (
      SELECT docs.id, docs.embedding <=> req.embedding AS distance FROM docs WHERE docs.category = req.category
      ORDER BY distance, docs.id LIMIT 20
    ) hit
  ), fused AS (
    SELECT line_no, id, sum(1.0::double precision / (60 + rank)) AS score
    FROM (SELECT * FROM lexical UNION ALL SELECT * FROM semantic) ranks GROUP BY line_no, id
  ), ranked AS (
    SELECT *, row_number() OVER (PARTITION BY line_no ORDER BY score DESC, id) AS position FROM fused
  )
  SELECT line_no, id, score FROM ranked WHERE position <= 5 ORDER BY line_no, position;
$$;
