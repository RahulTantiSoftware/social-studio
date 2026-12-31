package com.socialstudio.server.repository;

import com.socialstudio.server.domain.ProductionTemplate;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

public interface ProductionTemplateRepository extends JpaRepository<ProductionTemplate, String> {

    Optional<ProductionTemplate> findBySlug(String slug);

    @Query("SELECT t FROM ProductionTemplate t WHERE t.studioScope = :scope AND t.active = true "
            + "AND (t.ownerUserId IS NULL OR t.ownerUserId = :ownerUserId) "
            + "ORDER BY t.sortOrder ASC, t.title ASC")
    List<ProductionTemplate> findActiveForScopeAndUser(
            @Param("scope") String scope,
            @Param("ownerUserId") String ownerUserId
    );

    @Query("SELECT t FROM ProductionTemplate t WHERE t.studioScope = :scope AND t.active = true "
            + "AND t.ownerUserId IS NULL ORDER BY t.sortOrder ASC, t.title ASC")
    List<ProductionTemplate> findActiveGlobalByScope(@Param("scope") String scope);

    List<ProductionTemplate> findAllByOrderByStudioScopeAscSortOrderAscTitleAsc();

    @Modifying
    @Query("UPDATE ProductionTemplate t SET t.usageCount = t.usageCount + 1 WHERE t.id = :id")
    int incrementUsageCount(@Param("id") String id);
}
