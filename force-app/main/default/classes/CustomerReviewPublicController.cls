
public without sharing class CustomerReviewPublicController {

    public class PublicReview {
        @AuraEnabled public Id id { get; set; }
        @AuraEnabled public String customerName { get; set; }
        @AuraEnabled public Integer rating { get; set; }
        @AuraEnabled public String title { get; set; }
        @AuraEnabled public String reviewText { get; set; }
    }

    public class PublicReviewData {
        @AuraEnabled public List<PublicReview> reviews { get; set; }
        @AuraEnabled public Integer reviewCount { get; set; }
        @AuraEnabled public Decimal averageRating { get; set; }
        @AuraEnabled public Boolean canReview { get; set; }
        @AuraEnabled public Boolean hasReview { get; set; }

        public PublicReviewData() {
            reviews = new List<PublicReview>();
            reviewCount = 0;
            averageRating = 0;
            canReview = false;
            hasReview = false;
        }
    }

    // ==========================================
    // PUBLIC APPROVED REVIEWS ONLY
    // ==========================================

    @AuraEnabled(cacheable=true)
    public static PublicReviewData getPublicReviewData(
        Id perfumeId
    ) {

        if (perfumeId == null) {
            throw new AuraHandledException(
                'Perfume ID is required.'
            );
        }

        PublicReviewData result = new PublicReviewData();

        List<Customer_Review__c> approvedReviews = [
            SELECT Id, Rating__c,
                   Review_Title__c,
                   Review_Text__c,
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

            PublicReview row = new PublicReview();

            row.id = review.Id;
            row.rating = review.Rating__c.intValue();
            row.title = review.Review_Title__c;
            row.reviewText = review.Review_Text__c;

            String firstName = review.Customer__r.FirstName;
            String lastName = review.Customer__r.LastName;

            row.customerName =
                (String.isBlank(firstName)
                    ? 'Customer'
                    : firstName) +
                (String.isBlank(lastName)
                    ? ''
                    : ' ' + lastName.left(1) + '.');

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

        result.reviewCount =
            (Integer) summary.get('total');

        Decimal average =
            (Decimal) summary.get('average');

        result.averageRating =
            average == null ? 0 : average.setScale(1);

        return result;
    }
}
