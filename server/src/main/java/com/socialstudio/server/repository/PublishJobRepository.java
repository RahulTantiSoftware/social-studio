package com.socialstudio.server.repository;

import com.socialstudio.server.domain.PublishJob;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;

public interface PublishJobRepository extends JpaRepository<PublishJob, String> {
    List<PublishJob> findByMediaAssetIdOrderByCreatedAtDesc(String mediaAssetId);
    boolean existsByMediaAssetId(String mediaAssetId);
    void deleteByMediaAssetId(String mediaAssetId);
    void deleteBySocialAccountId(String socialAccountId);
    List<PublishJob> findBySocialAccountUserIdOrderByCreatedAtDesc(String userId);
    List<PublishJob> findAllByOrderByCreatedAtDesc();
}
