package com.socialstudio.server.repository;

import com.socialstudio.server.domain.MediaAsset;
import org.springframework.data.jpa.repository.JpaRepository;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

public interface MediaAssetRepository extends JpaRepository<MediaAsset, String> {
    List<MediaAsset> findByUserIdOrderByCreatedAtDesc(String userId);
    List<MediaAsset> findByConversationIdOrderByCreatedAtDesc(String conversationId);
    List<MediaAsset> findAllByOrderByCreatedAtDesc();
    Optional<MediaAsset> findByConversationIdAndLocalFilePath(String conversationId, String localFilePath);
    Optional<MediaAsset> findFirstByDriveFileIdOrderByCreatedAtDesc(String driveFileId);
    Optional<MediaAsset> findFirstByR2VideoKeyOrderByCreatedAtDesc(String r2VideoKey);
    long countByUserIdAndCreatedAtAfter(String userId, Instant after);
}
