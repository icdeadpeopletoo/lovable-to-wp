<?php
/**
 * lovable-to-wp runtime: leads from converted forms, webhook, settings, front-end script.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

add_action( 'init', function () {
	register_post_type(
		'l2wp_lead',
		array(
			'label'        => __( 'Leads', 'l2wp' ),
			'public'       => false,
			'show_ui'      => true,
			'menu_icon'    => 'dashicons-email-alt',
			'supports'     => array( 'title', 'custom-fields' ),
			'capabilities' => array( 'create_posts' => 'do_not_allow' ),
			'map_meta_cap' => true,
		)
	);
} );

add_action( 'wp_enqueue_scripts', function () {
	$file = '/assets/runtime.js';
	$path = get_stylesheet_directory() . $file;
	if ( ! file_exists( $path ) ) {
		return;
	}
	wp_enqueue_script( 'l2wp-runtime', get_stylesheet_directory_uri() . $file, array(), (string) filemtime( $path ), array( 'in_footer' => true ) );
	$thank_you = get_option( 'l2wp_thankyou_path', '' );
	wp_localize_script(
		'l2wp-runtime',
		'l2wpRuntime',
		array(
			'endpoint'       => esc_url_raw( rest_url( 'l2wp/v1/submit' ) ),
			'thankYou'       => $thank_you ? home_url( $thank_you ) : '',
			'successMessage' => get_option( 'l2wp_success_message', '' ),
		)
	);
} );

add_action( 'rest_api_init', function () {
	register_rest_route(
		'l2wp/v1',
		'/submit',
		array(
			'methods'             => 'POST',
			'permission_callback' => '__return_true',
			'callback'            => 'l2wp_handle_submit',
		)
	);
} );

/**
 * Store a submission as a lead, notify by email and forward it to the webhook.
 *
 * @param WP_REST_Request $request Request.
 * @return WP_REST_Response|WP_Error
 */
function l2wp_handle_submit( WP_REST_Request $request ) {
	$data = $request->get_json_params();
	if ( ! is_array( $data ) || empty( $data['fields'] ) || ! is_array( $data['fields'] ) ) {
		return new WP_Error( 'l2wp_bad_request', 'No fields', array( 'status' => 400 ) );
	}
	// Spam: honeypot filled, or submitted faster than a person can type.
	$started = isset( $data['started'] ) ? (int) $data['started'] : 0;
	if ( ! empty( $data['hp'] ) || ( $started && ( time() * 1000 - $started ) < 2000 ) ) {
		return new WP_REST_Response( array( 'ok' => true ), 200 );
	}
	$fields = array();
	foreach ( $data['fields'] as $key => $value ) {
		$fields[ sanitize_key( $key ) ] = sanitize_textarea_field( (string) $value );
	}
	$attribution = array();
	if ( ! empty( $data['attribution'] ) && is_array( $data['attribution'] ) ) {
		foreach ( $data['attribution'] as $key => $value ) {
			$attribution[ sanitize_key( $key ) ] = sanitize_text_field( (string) $value );
		}
	}
	$form = sanitize_text_field( isset( $data['form'] ) ? $data['form'] : 'form' );
	$page = sanitize_text_field( isset( $data['page'] ) ? $data['page'] : '' );
	$name = trim( ( isset( $fields['firstname'] ) ? $fields['firstname'] : ( isset( $fields['name'] ) ? $fields['name'] : '' ) ) . ' ' . ( isset( $fields['lastname'] ) ? $fields['lastname'] : '' ) );

	$id = wp_insert_post(
		array(
			'post_type'   => 'l2wp_lead',
			'post_status' => 'private',
			'post_title'  => sprintf( '%s: %s', $form, $name ? $name : ( isset( $fields['email'] ) ? $fields['email'] : current_time( 'mysql' ) ) ),
		),
		true
	);
	if ( is_wp_error( $id ) ) {
		return $id;
	}
	foreach ( $fields as $key => $value ) {
		update_post_meta( $id, 'field_' . $key, $value );
	}
	update_post_meta( $id, '_l2wp_form', $form );
	update_post_meta( $id, '_l2wp_page', $page );
	update_post_meta( $id, '_l2wp_attribution', $attribution );

	$payload = array(
		'id'          => $id,
		'form'        => $form,
		'page'        => $page,
		'fields'      => $fields,
		'attribution' => $attribution,
		'site'        => home_url(),
		'created'     => gmdate( 'c' ),
	);

	$webhook = get_option( 'l2wp_webhook_url', '' );
	if ( $webhook ) {
		wp_remote_post(
			$webhook,
			array(
				'blocking' => false,
				'timeout'  => 5,
				'headers'  => array( 'Content-Type' => 'application/json' ),
				'body'     => wp_json_encode( $payload ),
			)
		);
	}
	$to = get_option( 'l2wp_notify_email', get_option( 'admin_email' ) );
	if ( $to ) {
		$lines = array();
		foreach ( $fields as $key => $value ) {
			$lines[] = $key . ': ' . $value;
		}
		wp_mail( $to, sprintf( '[%s] New lead: %s', wp_specialchars_decode( get_bloginfo( 'name' ) ), $form ), implode( "\n", $lines ) . "\n\nPage: " . $page );
	}
	do_action( 'l2wp_lead_created', $id, $payload );
	return new WP_REST_Response( array( 'ok' => true ), 200 );
}

add_action( 'admin_init', function () {
	foreach ( array( 'l2wp_webhook_url' => 'esc_url_raw', 'l2wp_notify_email' => 'sanitize_email', 'l2wp_thankyou_path' => 'sanitize_text_field', 'l2wp_success_message' => 'sanitize_text_field' ) as $option => $sanitize ) {
		register_setting( 'l2wp', $option, array( 'sanitize_callback' => $sanitize ) );
	}
} );

add_action( 'admin_menu', function () {
	add_options_page( 'Lovable forms', 'Lovable forms', 'manage_options', 'l2wp', function () {
		$fields = array(
			'l2wp_webhook_url'     => array( 'Webhook URL (n8n, Zapier, CRM)', 'url' ),
			'l2wp_notify_email'    => array( 'Notification email', 'email' ),
			'l2wp_thankyou_path'   => array( 'Thank-you page path (e.g. /thank-you)', 'text' ),
			'l2wp_success_message' => array( 'Success message (when no thank-you page)', 'text' ),
		);
		echo '<div class="wrap"><h1>Lovable forms</h1><form method="post" action="options.php">';
		settings_fields( 'l2wp' );
		echo '<table class="form-table">';
		foreach ( $fields as $key => $field ) {
			printf(
				'<tr><th><label for="%1$s">%2$s</label></th><td><input class="regular-text" type="%3$s" id="%1$s" name="%1$s" value="%4$s"></td></tr>',
				esc_attr( $key ),
				esc_html( $field[0] ),
				esc_attr( $field[1] ),
				esc_attr( get_option( $key, '' ) )
			);
		}
		echo '</table>';
		submit_button();
		echo '</form></div>';
	} );
} );
