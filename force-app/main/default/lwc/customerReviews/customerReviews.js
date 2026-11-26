
import { LightningElement, api } from 'lwc';
import isGuest from '@salesforce/user/isGuest';

import getReviewData
    from '@salesforce/apex/CustomerReviewController.getReviewData';

import saveReview
    from '@salesforce/apex/CustomerReviewController.saveReview';
import getPublicReviewData
    from '@salesforce/apex/CustomerReviewPublicController.getPublicReviewData';

export default class CustomerReviews extends LightningElement {

    _perfumeId;
    data;
    isLoading = false;
    isSaving = false;
    showForm = false;

    rating = '5';
    reviewTitle = '';
    reviewText = '';
    message = '';
    errorMessage = '';

    isGuest = isGuest;

    ratingOptions = [
        { label: '★★★★★ - 5 Stars', value: '5' },
        { label: '★★★★☆ - 4 Stars', value: '4' },
        { label: '★★★☆☆ - 3 Stars', value: '3' },
        { label: '★★☆☆☆ - 2 Stars', value: '2' },
        { label: '★☆☆☆☆ - 1 Star', value: '1' }
    ];

    @api
    get perfumeId() {
        return this._perfumeId;
    }

    set perfumeId(value) {
        if (this._perfumeId !== value) {
            this._perfumeId = value;
            this.data = undefined;
            this.showForm = false;
            this.message = '';
            this.loadReviews();
        }
    }

    async loadReviews() {

        if (!this._perfumeId) {
            return;
        }

        const currentId = this._perfumeId;
        this.isLoading = true;
        this.errorMessage = '';

        try {

            const response = this.isGuest
                ? await getPublicReviewData({
                    perfumeId: currentId
                })
                : await getReviewData({
                    perfumeId: currentId
                });


            if (currentId !== this._perfumeId) {
                return;
            }

            this.data = {
                ...response,
                reviews: (response.reviews || []).map(review => ({
                    ...review,
                    stars:
                        '★'.repeat(review.rating) +
                        '☆'.repeat(5 - review.rating)
                }))
            };

        } catch (error) {
            if (currentId === this._perfumeId) {
                this.errorMessage =
                    error?.body?.message ||
                    'Unable to load reviews.';
            }
        } finally {
            if (currentId === this._perfumeId) {
                this.isLoading = false;
            }
        }
    }

    get reviews() {
        return this.data?.reviews || [];
    }

    get hasReviews() {
        return this.reviews.length > 0;
    }

    get averageRating() {
        return this.data?.averageRating ?? 0;
    }

    get reviewCount() {
        return this.data?.reviewCount || 0;
    }

    get canReview() {
        return this.data?.canReview === true;
    }

    get hasReview() {
        return this.data?.hasReview === true;
    }

    get reviewButtonLabel() {
        return this.hasReview
            ? 'Edit Your Review'
            : 'Write a Review';
    }

    get unavailableMessage() {

        if (this.isGuest) {
            return 'Please sign in to review this perfume.';
        }

        return 'Only customers with a paid and delivered order can review this perfume.';
    }

    handleOpenForm() {

        if (!this.canReview) {
            return;
        }

        this.rating = this.hasReview
            ? String(this.data.myRating)
            : '5';

        this.reviewTitle = this.data.myTitle || '';
        this.reviewText = this.data.myText || '';

        this.showForm = true;
        this.message = '';
    }

    handleRatingChange(event) {
        this.rating = event.detail.value;
    }

    handleTitleChange(event) {
        this.reviewTitle = event.target.value;
    }

    handleTextChange(event) {
        this.reviewText = event.target.value;
    }

    handleCancel() {
        this.showForm = false;
    }

    async handleSubmit() {

        if (
            this.isSaving ||
            !this.canReview ||
            !this.reviewTitle.trim() ||
            !this.reviewText.trim()
        ) {
            return;
        }

        this.isSaving = true;
        this.errorMessage = '';

        try {
            await saveReview({
                perfumeId: this._perfumeId,
                rating: Number(this.rating),
                title: this.reviewTitle,
                reviewText: this.reviewText
            });

            this.showForm = false;
            this.message =
                'Your review has been submitted for approval.';

            await this.loadReviews();

        } catch (error) {
            this.errorMessage =
                error?.body?.message ||
                'Unable to submit your review.';
        } finally {
            this.isSaving = false;
        }
    }
}
