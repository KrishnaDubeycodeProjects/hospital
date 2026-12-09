package com.qdischarge.clinicqueue.mbmc.service;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Map;

/**
 * Append-only audit trail for MBMC administrative actions, sensitive reads, exports, and auth events.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class MbmcAuditService {

    private final NamedParameterJdbcTemplate jdbc;
    private final MbmcSchemaService schemaService;

    public void record(String actorId, String actorRole, String action, String entityType,
                       String entityId, String beforeSummary, String afterSummary,
                       String reason, String sourceChannel) {
        try {
            schemaService.ensureSchema();
            jdbc.update(
                    "INSERT INTO clinicqueue.mbmc_audit_events " +
                    "(actor_id, actor_role, action, entity_type, entity_id, before_summary, after_summary, reason, source_channel) " +
                    "VALUES (:actor, :role, :action, :etype, :eid, :before, :after, :reason, :chan)",
                    new MapSqlParameterSource()
                            .addValue("actor", actorId != null ? actorId : "SYSTEM")
                            .addValue("role", actorRole != null ? actorRole : "SYSTEM")
                            .addValue("action", action)
                            .addValue("etype", entityType)
                            .addValue("eid", entityId)
                            .addValue("before", truncate(beforeSummary, 1000))
                            .addValue("after", truncate(afterSummary, 1000))
                            .addValue("reason", truncate(reason, 500))
                            .addValue("chan", sourceChannel != null ? sourceChannel : "WEB_ADMIN"));
        } catch (Exception e) {
            log.warn("Audit log insert failed for {} {}: {}", action, entityType, e.getMessage());
        }
    }

    public List<Map<String, Object>> list(String actor, String action, String entityType, int limit) {
        schemaService.ensureSchema();
        StringBuilder sql = new StringBuilder(
                "SELECT id, actor_id AS \"actorId\", actor_role AS \"actorRole\", action, " +
                "entity_type AS \"entityType\", entity_id AS \"entityId\", before_summary AS \"beforeSummary\", " +
                "after_summary AS \"afterSummary\", reason, source_channel AS \"sourceChannel\", created_at AS \"createdAt\" " +
                "FROM clinicqueue.mbmc_audit_events WHERE 1=1");
        MapSqlParameterSource params = new MapSqlParameterSource("lim", Math.min(Math.max(limit, 1), 500));
        if (actor != null && !actor.isBlank()) {
            sql.append(" AND LOWER(actor_id) LIKE LOWER(:actor)");
            params.addValue("actor", "%" + actor.trim() + "%");
        }
        if (action != null && !action.isBlank()) {
            sql.append(" AND UPPER(action) = UPPER(:action)");
            params.addValue("action", action.trim());
        }
        if (entityType != null && !entityType.isBlank()) {
            sql.append(" AND UPPER(entity_type) = UPPER(:etype)");
            params.addValue("etype", entityType.trim());
        }
        sql.append(" ORDER BY created_at DESC, id DESC LIMIT :lim");
        return jdbc.queryForList(sql.toString(), params);
    }

    private static String truncate(String s, int max) {
        if (s == null) return null;
        return s.length() <= max ? s : s.substring(0, max);
    }
}
