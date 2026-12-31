package com.socialstudio.server.domain;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

/**
 * Versioned, DB-backed Production Blueprint Template (strictly studio-isolated: MOTION vs FLOW).
 * Supports both Global System Blueprints (ownerUserId == null) and per-user Custom Templates.
 */
@Entity
@Table(
        name = "production_templates",
        indexes = {
                @Index(name = "idx_prod_tpl_scope_active_order", columnList = "studio_scope, active, sort_order"),
                @Index(name = "idx_prod_tpl_owner", columnList = "owner_user_id")
        },
        uniqueConstraints = {
                @UniqueConstraint(name = "uk_prod_tpl_slug", columnNames = {"slug"})
        }
)
public class ProductionTemplate {

    @Id
    @Column(length = 36)
    private String id = UUID.randomUUID().toString();

    @Column(nullable = false, unique = true, length = 80)
    private String slug;

    /** MOTION or FLOW — strictly isolated between Motion Studio & Google Flow chats. */
    @Column(name = "studio_scope", nullable = false, length = 16)
    private String studioScope = "MOTION";

    /** Category tab key (e.g. CREATE, ANALYZE, EDIT, PACKAGING, STAGES, RETAKE, THUMBNAILS). */
    @Column(nullable = false, length = 32)
    private String category = "CREATE";

    @Column(nullable = false, length = 48)
    private String categoryLabel = "Create";

    @Column(nullable = false, length = 120)
    private String title;

    @Column(nullable = false, length = 280)
    private String subtitle;

    @Column(length = 40)
    private String iconName = "Sparkles";

    /** Visual preview image URL showing what videos built from this blueprint look like. */
    @Column(length = 255)
    private String previewImageUrl;

    @Column(length = 24)
    private String aspectRatio = "9:16";

    /** ANALYZE (0 credits, script/research only) or VIDEO (full production / render / thumbnail). */
    @Column(nullable = false, length = 16)
    private String targetRoute = "ANALYZE";

    /** FREE_0_CR, TTS_ONLY, FLOW_CLIPS, LOW_RETAKE */
    @Column(nullable = false, length = 24)
    private String creditTier = "FREE_0_CR";

    @Column(length = 48)
    private String creditBadge = "0 cr • Script First";

    @Column(length = 64)
    private String estimatedTimeLabel = "Instant (~20s)";

    /** JSON array of short advantage tags shown on card (e.g. ["Parallax 3D", ">=28px Text", "WatchSpeed 90+"]). */
    @Lob
    @Column(nullable = false)
    private String badgesJson = "[]";

    /** JSON object describing enforced Visual & Engine DNA rules for zero-drift execution. */
    @Lob
    @Column(nullable = false)
    private String visualDnaJson = "{}";

    /** JSON array of Guided Form field specs ({key, label, type, placeholder, required, options[], defaultValue}). */
    @Lob
    @Column(nullable = false)
    private String fieldsSchemaJson = "[]";

    /** JSON array of deterministic QA gates appended to compiled blueprint contract. */
    @Lob
    @Column(nullable = false)
    private String qaGatesJson = "[]";

    /** Structured skeleton compiled with validated user field values by studio TemplateCompilerStrategy. */
    @Lob
    @Column(nullable = false)
    private String promptSkeleton;

    @Column(nullable = false)
    private int version = 1;

    @Column(name = "sort_order", nullable = false)
    private int sortOrder = 100;

    @Column(nullable = false)
    private boolean builtIn = true;

    @Column(nullable = false)
    private boolean customized = false;

    @Column(nullable = false)
    private boolean active = true;

    @Column(nullable = false)
    private long usageCount = 0L;

    /** Null = Global system template visible to all users; non-null = Custom template scoped to one user/channel. */
    @Column(name = "owner_user_id", length = 36)
    private String ownerUserId;

    @Column(nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    @Column(nullable = false)
    private Instant updatedAt = Instant.now();

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }

    public String getSlug() { return slug; }
    public void setSlug(String slug) { this.slug = slug; }

    public String getStudioScope() { return studioScope; }
    public void setStudioScope(String studioScope) { this.studioScope = studioScope; }

    public String getCategory() { return category; }
    public void setCategory(String category) { this.category = category; }

    public String getCategoryLabel() { return categoryLabel; }
    public void setCategoryLabel(String categoryLabel) { this.categoryLabel = categoryLabel; }

    public String getTitle() { return title; }
    public void setTitle(String title) { this.title = title; }

    public String getSubtitle() { return subtitle; }
    public void setSubtitle(String subtitle) { this.subtitle = subtitle; }

    public String getIconName() { return iconName; }
    public void setIconName(String iconName) { this.iconName = iconName; }

    public String getPreviewImageUrl() { return previewImageUrl; }
    public void setPreviewImageUrl(String previewImageUrl) { this.previewImageUrl = previewImageUrl; }

    public String getAspectRatio() { return aspectRatio; }
    public void setAspectRatio(String aspectRatio) { this.aspectRatio = aspectRatio; }

    public String getTargetRoute() { return targetRoute; }
    public void setTargetRoute(String targetRoute) { this.targetRoute = targetRoute; }

    public String getCreditTier() { return creditTier; }
    public void setCreditTier(String creditTier) { this.creditTier = creditTier; }

    public String getCreditBadge() { return creditBadge; }
    public void setCreditBadge(String creditBadge) { this.creditBadge = creditBadge; }

    public String getEstimatedTimeLabel() { return estimatedTimeLabel; }
    public void setEstimatedTimeLabel(String estimatedTimeLabel) { this.estimatedTimeLabel = estimatedTimeLabel; }

    public String getBadgesJson() { return badgesJson; }
    public void setBadgesJson(String badgesJson) { this.badgesJson = badgesJson; }

    public String getVisualDnaJson() { return visualDnaJson; }
    public void setVisualDnaJson(String visualDnaJson) { this.visualDnaJson = visualDnaJson; }

    public String getFieldsSchemaJson() { return fieldsSchemaJson; }
    public void setFieldsSchemaJson(String fieldsSchemaJson) { this.fieldsSchemaJson = fieldsSchemaJson; }

    public String getQaGatesJson() { return qaGatesJson; }
    public void setQaGatesJson(String qaGatesJson) { this.qaGatesJson = qaGatesJson; }

    public String getPromptSkeleton() { return promptSkeleton; }
    public void setPromptSkeleton(String promptSkeleton) { this.promptSkeleton = promptSkeleton; }

    public int getVersion() { return version; }
    public void setVersion(int version) { this.version = version; }

    public int getSortOrder() { return sortOrder; }
    public void setSortOrder(int sortOrder) { this.sortOrder = sortOrder; }

    public boolean isBuiltIn() { return builtIn; }
    public void setBuiltIn(boolean builtIn) { this.builtIn = builtIn; }

    public boolean isCustomized() { return customized; }
    public void setCustomized(boolean customized) { this.customized = customized; }

    public boolean isActive() { return active; }
    public void setActive(boolean active) { this.active = active; }

    public long getUsageCount() { return usageCount; }
    public void setUsageCount(long usageCount) { this.usageCount = usageCount; }

    public String getOwnerUserId() { return ownerUserId; }
    public void setOwnerUserId(String ownerUserId) { this.ownerUserId = ownerUserId; }

    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }

    public Instant getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
