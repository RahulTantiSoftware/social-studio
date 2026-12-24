package com.socialstudio.server.repository;

import com.socialstudio.server.domain.PaymentOrder;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

public interface PaymentOrderRepository extends JpaRepository<PaymentOrder, String> {
    Optional<PaymentOrder> findByRazorpayOrderId(String razorpayOrderId);
    Optional<PaymentOrder> findByRazorpayPaymentId(String razorpayPaymentId);
    List<PaymentOrder> findByUserIdOrderByCreatedAtDesc(String userId);
    List<PaymentOrder> findTop10ByUserIdAndStatusOrderByCreatedAtDesc(String userId, PaymentOrder.Status status);
    List<PaymentOrder> findTop20ByStatusOrderByCreatedAtDesc(PaymentOrder.Status status);

    /**
     * Atomic idempotent transition CREATED -> PAID.
     * Guarantees at-most-once credit fulfillment even if /verify and webhook arrive simultaneously.
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE PaymentOrder o SET o.status = 'PAID', o.razorpayPaymentId = :paymentId, o.paidAt = :paidAt " +
           "WHERE o.razorpayOrderId = :orderId AND o.status = 'CREATED'")
    int atomicMarkPaid(
            @Param("orderId") String razorpayOrderId,
            @Param("paymentId") String razorpayPaymentId,
            @Param("paidAt") Instant paidAt
    );

    @Query("SELECT COALESCE(SUM(o.finalAmountPaise), 0) FROM PaymentOrder o WHERE o.status = 'PAID'")
    long sumPaidRevenuePaise();

    @Query("SELECT COUNT(o) FROM PaymentOrder o WHERE o.status = 'PAID'")
    long countPaidOrders();

    void deleteByUserId(String userId);
}
