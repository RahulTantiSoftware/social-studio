package com.socialstudio.server.api.dto;

import com.socialstudio.server.domain.User;
import java.time.Instant;

public record UserDto(
        String id,
        String username,
        String role,
        String channelName,
        boolean active,
        String subscriptionStatus,
        String subscriptionPlan,
        Instant subscriptionExpiresAt,
        boolean subscribed,
        String contactInfo,
        String email,
        String fullName,
        String avatarUrl,
        String mobileNumber,
        String contentNiche,
        boolean onboardingCompleted,
        int dailyVideoLimit,
        int maxVideoMinutes,
        long elevenLabsCreditsUsed,
        long elevenLabsAudioSeconds,
        String elevenLabsVoiceId,
        String elevenLabsModelId,
        long creditBalance,
        long totalCreditsPurchased,
        long totalCreditsUsed,
        String studioTrainingStatus,
        Instant studioTrainedAt,
        Instant deletedAt,
        Instant purgeAt,
        Instant createdAt
) {
    public static UserDto from(User u) {
        return new UserDto(
                u.getId(),
                u.getUsername(),
                u.getRole().name(),
                u.getChannelName(),
                u.isActive(),
                u.getSubscriptionStatus(),
                u.getSubscriptionPlan(),
                u.getSubscriptionExpiresAt(),
                u.isSubscribed(),
                u.getContactInfo(),
                u.getEmail(),
                u.getFullName(),
                u.getAvatarUrl(),
                u.getMobileNumber(),
                u.getContentNiche(),
                u.isOnboardingCompleted(),
                u.getDailyVideoLimit(),
                u.getMaxVideoMinutes(),
                u.getElevenLabsCreditsUsed(),
                u.getElevenLabsAudioSeconds(),
                u.getElevenLabsVoiceId(),
                u.getElevenLabsModelId(),
                u.getCreditBalance(),
                u.getTotalCreditsPurchased(),
                u.getTotalCreditsUsed(),
                u.getStudioTrainingStatus(),
                u.getStudioTrainedAt(),
                u.getDeletedAt(),
                u.getPurgeAt(),
                u.getCreatedAt()
        );
    }
}
