
import { LightningElement, wire } from 'lwc';

import {
    CurrentPageReference,
    NavigationMixin
} from 'lightning/navigation';

import Toast from 'lightning/toast';
import isGuest from '@salesforce/user/isGuest';

import {
    MessageContext,
    publish
} from 'lightning/messageService';

import WISHLIST_UPDATE
    from '@salesforce/messageChannel/WishlistUpdate__c';

import CART_UPDATE
    from '@salesforce/messageChannel/CartUpdate__c';

import getWishlist
    from '@salesforce/apex/WishlistController.getWishlist';

import removeFromWishlist
    from '@salesforce/apex/WishlistController.removeFromWishlist';

import getCartFresh
    from '@salesforce/apex/CartController.getCartFresh';

import addToCart
    from '@salesforce/apex/CartController.addToCart';

import updateQuantity
    from '@salesforce/apex/CartController.updateQuantity';

import removeCartItem
    from '@salesforce/apex/CartController.removeCartItem';

export default class MyWishlist extends NavigationMixin(LightningElement) {

    // ==========================================
    // USER AND WISHLIST
    // ==========================================

    isGuestUser = isGuest;

    wishlistItems = [];

    isLoading = true;
    isRemoving = false;

    errorMessage = '';

    // ==========================================
    // CART STATE
    // ==========================================

    cartItemsByPerfume = new Map();

    updatingCartIds = new Set();

    cartReady = false;
    isCartLoading = false;
    cartErrorMessage = '';

    cartRequestId = 0;
    componentDisconnected = false;

    // ==========================================
    // LMS MESSAGE CONTEXT
    // ==========================================

    @wire(MessageContext)
    messageContext;

    // ==========================================
    // CURRENT PAGE REFERENCE
    // ==========================================

    @wire(CurrentPageReference)
    currentPageReference;

    // ==========================================
    // INITIAL LOAD
    // ==========================================

    connectedCallback() {

        this.componentDisconnected = false;

        if (this.isGuestUser) {
            this.isLoading = false;
            return;
        }

        this.loadWishlist();
    }

    disconnectedCallback() {

        this.componentDisconnected = true;

        // Ignore pending old Cart responses.
        this.cartRequestId++;
    }

    // ==========================================
    // LOAD WISHLIST
    // ==========================================

    async loadWishlist() {

        if (this.isGuestUser) {
            this.isLoading = false;
            return;
        }

        this.isLoading = true;
        this.errorMessage = '';

        try {

            const result = await getWishlist();

            if (this.componentDisconnected) {
                return;
            }

            this.wishlistItems = (result || []).map(item => ({
                ...item
            }));

            this.decorateWishlistItems();

            // Get existing quantities from Salesforce Cart.
            await this.loadCartQuantities();

        } catch (error) {

            if (this.componentDisconnected) {
                return;
            }

            this.wishlistItems = [];

            this.errorMessage =
                this.getErrorMessage(error);

            this.showToast(
                'Wishlist Error',
                this.errorMessage,
                'error'
            );

        } finally {

            if (!this.componentDisconnected) {
                this.isLoading = false;
            }
        }
    }

    // ==========================================
    // WISHLIST GETTERS
    // ==========================================

    get hasItems() {
        return this.wishlistItems.length > 0;
    }

    get showEmpty() {

        return !this.isLoading &&
            !this.isGuestUser &&
            !this.errorMessage &&
            !this.hasItems;
    }

    get wishlistCount() {
        return this.wishlistItems.length;
    }

    // ==========================================
    // GET FRESH CART QUANTITIES
    // ==========================================

    async loadCartQuantities() {

        if (this.isGuestUser) {
            return;
        }

        const requestId = ++this.cartRequestId;

        this.isCartLoading = true;
        this.cartReady = false;
        this.cartErrorMessage = '';

        this.decorateWishlistItems();

        try {

            const response = await getCartFresh();

            if (
                this.componentDisconnected ||
                requestId !== this.cartRequestId
            ) {
                return;
            }

            const updatedMap = new Map();

            (response?.items || []).forEach(item => {

                if (item.Perfume__c) {

                    updatedMap.set(item.Perfume__c, {

                        cartItemId: item.Id,

                        quantity: Number(
                            item.Quantity__c ?? 0
                        ),

                        latestStock:
                            item.Perfume__r?.Stock_Quantity__c,

                        latestActive:
                            item.Perfume__r?.Active__c
                    });
                }
            });

            this.cartItemsByPerfume = updatedMap;

            this.cartReady = true;

        } catch (error) {

            if (
                this.componentDisconnected ||
                requestId !== this.cartRequestId
            ) {
                return;
            }

            this.cartErrorMessage =
                this.getErrorMessage(error);

            this.cartReady = false;

            // Avoid showing stale Cart quantities.
            this.cartItemsByPerfume = new Map();

        } finally {

            if (
                !this.componentDisconnected &&
                requestId === this.cartRequestId
            ) {

                this.isCartLoading = false;

                this.decorateWishlistItems();
            }
        }
    }

    handleRetryCart() {
        this.loadCartQuantities();
    }

    // ==========================================
    // PREPARE PRODUCT DISPLAY STATES
    // ==========================================

    decorateWishlistItems() {

        this.wishlistItems = this.wishlistItems.map(item => {

            const perfume = item.Perfume__r;

            const existing =
                this.cartItemsByPerfume.get(
                    item.Perfume__c
                );

            const quantity = this.cartReady
                ? (existing?.quantity || 0)
                : 0;

            const stock = Number(
                existing?.latestStock ??
                perfume?.Stock_Quantity__c ??
                0
            );

            const active =
                existing?.latestActive ??
                perfume?.Active__c;

            const isActive = active === true;

            const isOutOfStock = stock <= 0;

            const isBusy =
                this.updatingCartIds.has(
                    item.Perfume__c
                );

            return {

                ...item,

                stockQuantity: stock,

                isOutOfStock,

                isAvailable:
                    isActive && !isOutOfStock,

                isCurrentlyUnavailable:
                    !isActive && !isOutOfStock,

                detailsLabel:
                    'View details for ' +
                    (
                        perfume?.Product_Name__c ||
                        'perfume'
                    ),

                cartQuantity: quantity,

                isInCart: quantity > 0,

                isCartUpdating: isBusy,

                isAddDisabled:
                    !this.cartReady ||
                    isBusy ||
                    !isActive ||
                    isOutOfStock,

                isIncreaseDisabled:
                    !this.cartReady ||
                    isBusy ||
                    !isActive ||
                    isOutOfStock ||
                    quantity >= stock
            };
        });
    }

    // ==========================================
    // PRODUCT DETAILS NAVIGATION
    // ==========================================

    handleViewDetails(event) {

        event.stopPropagation();

        const perfumeId =
            event.currentTarget.dataset.perfumeId;

        if (!perfumeId) {
            return;
        }

        this[NavigationMixin.Navigate]({

            type: 'comm__namedPage',

            attributes: {
                name: 'Product_Details__c'
            },

            state: {

                c__recordId: perfumeId,

                c__source: 'wishlist',

                c__returnPage:
                    this.currentPageReference
                        ?.attributes?.name ||
                    'Wishlist__c'
            }
        });
    }

    // ==========================================
    // PREVENT CART BUTTON FROM OPENING DETAILS
    // ==========================================

    stopCardNavigation(event) {
        event.stopPropagation();
    }

    // ==========================================
    // ADD TO CART BUTTON
    // ==========================================

    handleAddToCart(event) {

        event.preventDefault();
        event.stopPropagation();

        const perfumeId =
            event.currentTarget.dataset.perfumeId;

        this.changeCartQuantity(
            perfumeId,
            'add'
        );
    }

    // ==========================================
    // INCREASE QUANTITY BUTTON
    // ==========================================

    handleIncreaseQuantity(event) {

        event.preventDefault();
        event.stopPropagation();

        const perfumeId =
            event.currentTarget.dataset.perfumeId;

        this.changeCartQuantity(
            perfumeId,
            'increase'
        );
    }

    // ==========================================
    // DECREASE QUANTITY BUTTON
    // ==========================================

    handleDecreaseQuantity(event) {

        event.preventDefault();
        event.stopPropagation();

        const perfumeId =
            event.currentTarget.dataset.perfumeId;

        this.changeCartQuantity(
            perfumeId,
            'decrease'
        );
    }

    // ==========================================
    // COMMON CART QUANTITY HANDLER
    // ==========================================

    async changeCartQuantity(perfumeId, action) {

        if (
            !perfumeId ||
            this.updatingCartIds.has(perfumeId)
        ) {
            return;
        }

        if (this.isGuestUser) {
            this.handleGuestLogin();
            return;
        }

        if (!this.cartReady) {

            this.showToast(
                'Cart Unavailable',
                'Retry loading your cart first.',
                'error'
            );

            return;
        }

        const wishlistItem = this.wishlistItems.find(
            item => item.Perfume__c === perfumeId
        );

        if (!wishlistItem) {
            return;
        }

        const existing =
            this.cartItemsByPerfume.get(perfumeId);

        const currentQuantity = Number(
            existing?.quantity || 0
        );

        const stock = Number(
            wishlistItem.stockQuantity ?? 0
        );

        const canIncrease =
            wishlistItem.isAvailable &&
            currentQuantity < stock;

        // Stock and availability validation.
        if (
            action !== 'decrease' &&
            !canIncrease
        ) {

            this.showToast(
                'Stock Unavailable',
                'No more quantity is available for this perfume.',
                'error'
            );

            return;
        }

        if (
            action === 'decrease' &&
            (!existing || currentQuantity <= 0)
        ) {
            return;
        }

        // Prevent duplicate clicks for same perfume.
        this.updatingCartIds = new Set([
            ...this.updatingCartIds,
            perfumeId
        ]);

        this.decorateWishlistItems();

        let saved = false;

        try {

            // ==================================
            // MINUS BUTTON
            // ==================================

            if (action === 'decrease') {

                if (currentQuantity === 1) {

                    // Quantity becomes zero: remove Cart Item.
                    await removeCartItem({
                        cartItemId: existing.cartItemId
                    });

                } else {

                    await updateQuantity({

                        cartItemId:
                            existing.cartItemId,

                        quantity:
                            currentQuantity - 1
                    });
                }

            // ==================================
            // PLUS BUTTON / EXISTING CART ITEM
            // ==================================

            } else if (
                existing &&
                currentQuantity > 0
            ) {

                await updateQuantity({

                    cartItemId:
                        existing.cartItemId,

                    quantity:
                        currentQuantity + 1
                });

            // ==================================
            // FIRST ADD TO CART
            // ==================================

            } else {

                await addToCart({
                    perfumeId: perfumeId,
                    quantity: 1
                });
            }

            saved = true;

            // ==================================
            // NOTIFY HEADER THROUGH LMS
            // ==================================

            publish(
                this.messageContext,
                CART_UPDATE,
                {

                    action:
                        action === 'decrease'
                            ? 'quantity_changed'
                            : 'added',

                    perfumeName:
                        wishlistItem.Perfume__r
                            ?.Product_Name__c || ''
                }
            );

            // ==================================
            // REFRESH QUANTITY FROM SALESFORCE
            // ==================================

            await this.loadCartQuantities();

            if (this.cartReady) {

                this.showToast(
                    'Cart Updated',
                    'Shopping cart updated successfully.',
                    'success'
                );

            } else {

                this.showToast(
                    'Cart Updated',
                    'Saved, but could not refresh the quantity. Please retry loading your cart.',
                    'warning'
                );
            }

        } catch (error) {

            this.showToast(
                saved
                    ? 'Cart Refresh Error'
                    : 'Cart Update Error',

                this.getErrorMessage(error),
                'error'
            );

        } finally {

            const updated = new Set(
                this.updatingCartIds
            );

            updated.delete(perfumeId);

            this.updatingCartIds = updated;

            this.decorateWishlistItems();
        }
    }

    // ==========================================
    // GUEST LOGIN
    // ==========================================

    handleGuestLogin() {

        this[NavigationMixin.Navigate]({

            type: 'comm__loginPage',

            attributes: {
                actionName: 'login'
            }
        });
    }

    // ==========================================
    // GUEST SHOP
    // ==========================================

    handleGuestShop() {

        this[NavigationMixin.Navigate]({

            type: 'comm__namedPage',

            attributes: {
                name: 'Shop__c'
            }
        });
    }

    // ==========================================
    // REMOVE FROM WISHLIST
    // ==========================================

    async handleRemove(event) {

        event.preventDefault();
        event.stopPropagation();

        const perfumeId =
            event.currentTarget.dataset.perfumeId;

        if (
            !perfumeId ||
            this.isRemoving
        ) {
            return;
        }

        this.isRemoving = true;

        try {

            await removeFromWishlist({
                perfumeId: perfumeId
            });

            this.wishlistItems =
                this.wishlistItems.filter(
                    item =>
                        item.Perfume__c !== perfumeId
                );

            publish(
                this.messageContext,
                WISHLIST_UPDATE,
                {
                    perfumeId: perfumeId,
                    isWishlisted: false
                }
            );

            this.showToast(
                'Removed from Wishlist',
                'Perfume has been removed successfully.',
                'success'
            );

        } catch (error) {

            this.showToast(
                'Unable to Remove',
                this.getErrorMessage(error),
                'error'
            );

        } finally {

            this.isRemoving = false;
        }
    }

    // ==========================================
    // RETRY LOADING
    // ==========================================

    handleRetry() {
        this.loadWishlist();
    }

    // ==========================================
    // TOAST HELPER
    // ==========================================

    showToast(title, message, variant) {

        Toast.show({
            label: title,
            message: message,
            variant: variant,
            mode: 'dismissible'
        }, this);
    }

    // ==========================================
    // ERROR MESSAGE HELPER
    // ==========================================

    getErrorMessage(error) {

        return error?.body?.message ||
            error?.message ||
            'Something went wrong. Please try again.';
    }
}
