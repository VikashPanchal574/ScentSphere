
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

    isGuestUser = isGuest;

    wishlistItems = [];
    isLoading = true;
    isRemoving = false;
    errorMessage = '';

    // CART
    cartMap = new Map();
    cartReady = false;
    cartError = '';
    busyIds = new Set();

    @wire(MessageContext)
    messageContext;

    @wire(CurrentPageReference)
    currentPageReference;

    // ==========================================
    // INITIAL LOAD
    // ==========================================

    connectedCallback() {
        if (this.isGuestUser) {
            this.isLoading = false;
            return;
        }

        this.loadWishlist();
    }

    // ==========================================
    // LOAD WISHLIST + CART
    // ==========================================

    async loadWishlist() {

        this.isLoading = true;
        this.errorMessage = '';

        try {
            const result = await getWishlist();

            this.wishlistItems = (result || []).map(item => ({
                ...item,
                ...this.productState(item)
            }));

        } catch (error) {
            this.wishlistItems = [];
            this.errorMessage = this.getErrorMessage(error);

            this.showToast(
                'Wishlist Error',
                this.errorMessage,
                'error'
            );

        } finally {
            this.isLoading = false;
        }

        if (!this.errorMessage) {
            await this.loadCart();
        }
    }

    // ==========================================
    // GET CURRENT CART
    // ==========================================

    async loadCart() {

        this.cartReady = false;
        this.cartError = '';
        this.refreshProducts();

        try {
            const response = await getCartFresh();

            const map = new Map();

            (response?.items || []).forEach(item => {
                map.set(item.Perfume__c, {
                    id: item.Id,
                    quantity: Number(item.Quantity__c || 0)
                });
            });

            this.cartMap = map;
            this.cartReady = true;

        } catch (error) {
            this.cartError = this.getErrorMessage(error);
            this.cartMap = new Map();
        }

        this.refreshProducts();
    }

    // ==========================================
    // PRODUCT UI STATE
    // ==========================================

    productState(item) {

        const perfume = item.Perfume__r;
        const stock = Number(perfume?.Stock_Quantity__c ?? 0);
        const active = perfume?.Active__c === true;

        const cartItem = this.cartMap.get(item.Perfume__c);
        const quantity = this.cartReady
            ? Number(cartItem?.quantity || 0)
            : 0;

        const busy = this.busyIds.has(item.Perfume__c);

        return {
            stockQuantity: stock,
            isOutOfStock: stock <= 0,
            isAvailable: active && stock > 0,
            isCurrentlyUnavailable: !active && stock > 0,

            detailsLabel:
                'View details for ' +
                (perfume?.Product_Name__c || 'perfume'),

            cartQuantity: quantity,
            isInCart: quantity > 0,
            cartBusy: busy,

            disableAdd:
                !this.cartReady || busy || !active || stock <= 0,

            disablePlus:
                !this.cartReady || busy ||
                !active || stock <= 0 || quantity >= stock
        };
    }

    refreshProducts() {
        this.wishlistItems = this.wishlistItems.map(item => ({
            ...item,
            ...this.productState(item)
        }));
    }

    // ==========================================
    // WISHLIST STATES
    // ==========================================

    get hasItems() {
        return this.wishlistItems.length > 0;
    }

    get wishlistCount() {
        return this.wishlistItems.length;
    }

    get showEmpty() {
        return !this.isLoading &&
            !this.isGuestUser &&
            !this.errorMessage &&
            !this.hasItems;
    }

    // ==========================================
    // PRODUCT DETAILS NAVIGATION
    // ==========================================

    handleViewDetails(event) {

        event.stopPropagation();

        const perfumeId =
            event.currentTarget.dataset.perfumeId;

        if (!perfumeId) return;

        this[NavigationMixin.Navigate]({
            type: 'comm__namedPage',
            attributes: {
                name: 'Product_Details__c'
            },
            state: {
                c__recordId: perfumeId,
                c__source: 'wishlist',
                c__returnPage:
                    this.currentPageReference?.attributes?.name ||
                    'Wishlist__c'
            }
        });
    }

    // ==========================================
    // CART BUTTON HANDLERS
    // ==========================================

    handleAddToCart(event) {
        event.stopPropagation();
        this.changeCart(event.currentTarget.dataset.perfumeId, 'add');
    }

    handleIncrease(event) {
        event.stopPropagation();
        this.changeCart(event.currentTarget.dataset.perfumeId, 'plus');
    }

    handleDecrease(event) {
        event.stopPropagation();
        this.changeCart(event.currentTarget.dataset.perfumeId, 'minus');
    }

    // ==========================================
    // COMMON CART METHOD
    // ==========================================

    async changeCart(perfumeId, action) {

        if (
            !perfumeId ||
            !this.cartReady ||
            this.busyIds.size > 0
        ) return;

        const item = this.wishlistItems.find(
            p => p.Perfume__c === perfumeId
        );

        if (!item) return;

        const existing = this.cartMap.get(perfumeId);
        const quantity = Number(existing?.quantity || 0);

        if (action !== 'minus' && (
            !item.isAvailable ||
            quantity >= item.stockQuantity
        )) return;

        if (action === 'minus' && quantity <= 0) return;

        this.busyIds = new Set([...this.busyIds, perfumeId]);
        this.refreshProducts();

        try {

            if (action === 'minus' && quantity === 1) {

                await removeCartItem({
                    cartItemId: existing.id
                });

            } else if (action === 'minus') {

                await updateQuantity({
                    cartItemId: existing.id,
                    quantity: quantity - 1
                });

            } else if (quantity > 0) {

                await updateQuantity({
                    cartItemId: existing.id,
                    quantity: quantity + 1
                });

            } else {

                await addToCart({
                    perfumeId,
                    quantity: 1
                });
            }

            // Existing Header badge and custom notification
            publish(this.messageContext, CART_UPDATE, {
                action: action === 'add'
                    ? 'added'
                    : 'quantity_changed',
                perfumeName: item.Perfume__r?.Product_Name__c || ''
            });

            // Fetch actual saved quantity
            await this.loadCart();

            if (!this.cartReady) {
                this.showToast(
                    'Cart Refresh Error',
                    'Cart updated, but could not refresh quantity.',
                    'warning'
                );
            }

        } catch (error) {
            this.showToast(
                'Cart Error',
                this.getErrorMessage(error),
                'error'
            );

        } finally {
            const updated = new Set(this.busyIds);
            updated.delete(perfumeId);
            this.busyIds = updated;
            this.refreshProducts();
        }
    }

    // ==========================================
    // GUEST NAVIGATION
    // ==========================================

    handleGuestLogin() {
        this[NavigationMixin.Navigate]({
            type: 'comm__loginPage',
            attributes: { actionName: 'login' }
        });
    }

    handleGuestShop() {
        this[NavigationMixin.Navigate]({
            type: 'comm__namedPage',
            attributes: { name: 'Shop__c' }
        });
    }

    // ==========================================
    // REMOVE FROM WISHLIST
    // ==========================================

    async handleRemove(event) {

        event.stopPropagation();

        const perfumeId =
            event.currentTarget.dataset.perfumeId;

        if (!perfumeId || this.isRemoving) return;

        this.isRemoving = true;

        try {
            await removeFromWishlist({ perfumeId });

            this.wishlistItems = this.wishlistItems.filter(
                item => item.Perfume__c !== perfumeId
            );

            // Existing Header yellow notification
            publish(this.messageContext, WISHLIST_UPDATE, {
                perfumeId,
                isWishlisted: false
            });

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
    // RETRY
    // ==========================================

    handleRetry() {
        this.loadWishlist();
    }

    handleRetryCart() {
        this.loadCart();
    }

    // ==========================================
    // ERROR HELPERS
    // ==========================================

    showToast(title, message, variant) {
        Toast.show({
            label: title,
            message,
            variant,
            mode: 'dismissible'
        }, this);
    }

    getErrorMessage(error) {
        return error?.body?.message ||
            error?.message ||
            'Something went wrong. Please try again.';
    }
}
