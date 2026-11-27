package com.socialstudio.server.api.dto;

import com.socialstudio.server.domain.User;
import java.time.Instant;

public record UserDto(
        String id,
        String username,
        String role,
        String channelName,
        boolean active,
        Instant createdAt
) {
    public static UserDto from(User u) {
        return new UserDto(
                u.getId(),
                u.getUsername(),
                u.getRole().name(),
                u.getChannelName(),
                u.isActive(),
                u.getCreatedAt()
        );
    }
}
