package com.socialstudio.server.repository;

import com.socialstudio.server.domain.SocialAccount;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;
import java.util.Optional;

public interface SocialAccountRepository extends JpaRepository<SocialAccount, String> {
    List<SocialAccount> findByUserId(String userId);
    Optional<SocialAccount> findByUserIdAndPlatformAndPlatformAccountId(
            String userId,
            SocialAccount.Platform platform,
            String platformAccountId
    );
    Optional<SocialAccount> findFirstByPlatformAndAccountNameIgnoreCase(
            SocialAccount.Platform platform,
            String accountName
    );
}
