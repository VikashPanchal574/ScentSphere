public without sharing class CustomerReviewController {

    public class ReviewRow {
        @AuraEnabled public Id id { get; set; }
        @AuraEnabled public String customerName { get; set; }
        @AuraEnabled public Integer rating { get; set; }
        @AuraEnabled public String title { get; set; }
        @AuraEnabled public String reviewText { get; set; }
        @AuraEnabled public DateTime createdOn { get; set; }
    }

    public class ReviewData {
        @AuraEnabled public List<ReviewRow> reviews { get; set; }
        @AuraEnabled public Integer reviewCount { get; set; }
        @AuraEnabled public Decimal averageRating { get; set; }
        @AuraEnabled public Boolean canReview { get; set; }
        @AuraEnabled public Boolean hasReview { get; set; }
        @AuraEnabled public String myStatus { get; set; }
        @AuraEnabled public Integer myRating { get; set; }
        @AuraEnabled public String myTitle { get; set; }
        @AuraEnabled public String myText { get; set; }

        public ReviewData() {
            reviews = new List<ReviewRow>();
            reviewCount = 0;
            averageRating = 0;
            canReview = false;
            hasReview = false;
        }
    }

    // ==========================================
    // CURRENT CUSTOMER CONTACT
    // ==========================================

    private static Id getCustomerContactId() {

        List<User> users = [
            SELECT ContactId
            FROM User
            WHERE Id = :UserInfo.getUserId()
            WITH SYSTEM_MODE
            LIMIT 1
        ];

        return users.isEmpty() ? null : users[0].ContactId;
    }

    // ==========================================
    // VERIFY ACTUAL PURCHASE
    // ==========================================

    private static Boolean hasEligiblePurchase(
        Id contactId,
        Id perfumeId
    ) {
        if (contactId == null || perfumeId == null) {
            return false;
        }

        List<Order_Item__c> items = [
            SELECT Customer_Order__c
            FROM Order_Item__c
            WHERE Perfume__c = :perfumeId
            AND Customer_Order__r.Customer__c = :contactId
            AND Customer_Order__r.Order_Status__c = 'Delivered'
            AND Customer_Order__r.Payment_Status__c = 'Paid'
            WITH SYSTEM_MODE
        ];

        Set<Id> orderIds = new Set<Id>();

        for (Order_Item__c item : items) {
            orderIds.add(item.Customer_Order__c);
        }

        if (orderIds.isEmpty()) {
            return false;
        }

        List<Payment__c> payments = [
            SELECT Id
            FROM Payment__c
            WHERE Customer_Order__c IN :orderIds
            AND Payment_Status__c = 'Paid'
            WITH SYSTEM_MODE
            LIMIT 1
        ];

        return !payments.isEmpty();
    }

    // ==========================================
    // FETCH PUBLIC REVIEWS + CUSTOMER ELIGIBILITY
    // ==========================================

    @AuraEnabled
    public static ReviewData getReviewData(Id perfumeId) {

        if (perfumeId == null) {
            throw new AuraHandledException(
                'Perfume ID is required.'
            );
        }

        ReviewData result = new ReviewData();

        List<Customer_Review__c> approvedReviews = [
            SELECT Id, Rating__c, Review_Title__c,
                   Review_Text__c, CreatedDate,
                   Customer__r.FirstName,
                   Customer__r.LastName
            FROM Customer_Review__c
            WHERE Perfume__c = :perfumeId
           AND Review_Status__c = 'Approved'
            WITH SYSTEM_MODE
            ORDER BY CreatedDate DESC
            LIMIT 50
        ];

        for (Customer_Review__c review : approvedReviews) {

            ReviewRow row = new ReviewRow();

            row.id = review.Id;
            row.rating = review.Rating__c.intValue();
            row.title = review.Review_Title__c;
            row.reviewText = review.Review_Text__c;
            row.createdOn = review.CreatedDate;

            String firstName = review.Customer__r.FirstName;
            String lastName = review.Customer__r.LastName;

            row.customerName =
                (String.isBlank(firstName) ? 'Customer' : firstName) +
                (String.isBlank(lastName) ? '' : ' ' + lastName.left(1) + '.');

            result.reviews.add(row);
        }

        AggregateResult summary = [
            SELECT COUNT(Id) total,
                   AVG(Rating__c) average
            FROM Customer_Review__c
            WHERE Perfume__c = :perfumeId
            AND Review_Status__c = 'Approved'
            WITH SYSTEM_MODE
        ];

        result.reviewCount = (Integer) summary.get('total');

        Decimal average = (Decimal) summary.get('average');
        result.averageRating =
            average == null ? 0 : average.setScale(1);

        Id contactId = getCustomerContactId();

        if (contactId == null) {
            return result;
        }

        result.canReview =
            hasEligiblePurchase(contactId, perfumeId);

        String reviewKey =
            String.valueOf(contactId) + '-' +
            String.valueOf(perfumeId);

        List<Customer_Review__c> ownReviews = [
            SELECT Id, Rating__c, Review_Title__c,
                   Review_Text__c, Review_Status__c
            FROM Customer_Review__c
            WHERE Review_Key__c = :reviewKey
            WITH SYSTEM_MODE
            LIMIT 1
        ];

        if (!ownReviews.isEmpty()) {

            Customer_Review__c own = ownReviews[0];

            result.hasReview = true;
             result.myStatus = own.Review_Status__c;
            result.myRating = own.Rating__c.intValue();
            result.myTitle = own.Review_Title__c;
            result.myText = own.Review_Text__c;
        }

        return result;
    }

    // ==========================================
    // SUBMIT OR EDIT VERIFIED REVIEW
    // ==========================================

    @AuraEnabled
    public static void saveReview(
        Id perfumeId,
        Integer rating,
        String title,
        String reviewText
    ) {

        Id contactId = getCustomerContactId();

        if (contactId == null) {
            throw new AuraHandledException(
                'Please sign in to write a review.'
            );
        }

        if (!hasEligiblePurchase(contactId, perfumeId)) {
            throw new AuraHandledException(
                'Only customers with a paid and delivered order can review this perfume.'
            );
        }

        if (rating == null || rating < 1 || rating > 5) {
            throw new AuraHandledException(
                'Please select a rating between 1 and 5.'
            );
        }

        if (
            String.isBlank(title) ||
            String.isBlank(reviewText) ||
            title.trim().length() > 150 ||
            reviewText.trim().length() > 5000
        ) {
            throw new AuraHandledException(
                'Please enter a valid review title and description.'
            );
        }

        String reviewKey =
            String.valueOf(contactId) + '-' +
            String.valueOf(perfumeId);

        List<Customer_Review__c> existing = [
            SELECT Id
            FROM Customer_Review__c
            WHERE Review_Key__c = :reviewKey
            WITH SYSTEM_MODE
            LIMIT 1
        ];

        Customer_Review__c reviewRecord;

        if (existing.isEmpty()) {

            reviewRecord = new Customer_Review__c(
                Perfume__c = perfumeId,
                Customer__c = contactId,
                Review_Key__c = reviewKey
            );

        } else {
            reviewRecord = new Customer_Review__c(
                Id = existing[0].Id
            );
        }

        reviewRecord.Rating__c = rating;
        reviewRecord.Review_Title__c = title.trim();
        reviewRecord.Review_Text__c = reviewText.trim();
       reviewRecord.Review_Status__c = 'Pending';
        reviewRecord.Verified_Purchase__c = true;

        if (existing.isEmpty()) {

            Database.insert(
                reviewRecord,
                AccessLevel.SYSTEM_MODE
            );

        } else {

            Database.update(
                reviewRecord,
                AccessLevel.SYSTEM_MODE
            );
        }
    }
}
