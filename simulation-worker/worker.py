# Import pika to connect to RabbitMQ message queue
import pika
# Import time for adding delays (like retrying connections)
import time
# Import json for parsing string messages into Python dictionaries
import json
# Import os to read environment variables (like the RabbitMQ URL)
import os
import subprocess
import sys
import resource
import signal

# Get the connection URL for RabbitMQ from the environment, or use a default
RABBITMQ_URL = os.environ.get('RABBITMQ_URL')

# Function to connect to RabbitMQ and create the necessary queues
def connect_queue():
    while True:
        try:
            # Set up the connection parameters
            params = pika.URLParameters(RABBITMQ_URL)
            # Create a blocking connection to the RabbitMQ server
            connection = pika.BlockingConnection(params)
            # Open a communication channel
            channel = connection.channel()
            channel.confirm_delivery()
            # Ensure the 'quantum_jobs' queue exists where we will listen for work
            channel.queue_declare(queue='quantum_jobs_dead', durable=True)
            channel.queue_declare(queue='quantum_jobs', durable=True, arguments={'x-queue-type': 'quorum', 'x-delivery-limit': 5, 'x-dead-letter-exchange': '', 'x-dead-letter-routing-key': 'quantum_jobs_dead'})
            return connection, channel
        except pika.exceptions.AMQPConnectionError:
            # If the connection fails (e.g., RabbitMQ is still starting up), wait 5 seconds and retry
            print("RabbitMQ not ready, retrying in 5 seconds...")
            time.sleep(5)

# We pass the files payload to the ephemeral container via stdin, and the container parses it and runs it.
def run_simulation(files, main_file, noise_model, status_callback=None):
    try:
        if status_callback:
            status_callback("Provisioning Sandbox...")
        # Execute with a clean environment, a dedicated unprivileged UID, and OS resource limits.
        cmd = [sys.executable, "sandbox_runner.py"]
        
        # Pass files, mainFile, and noiseModel via stdin as JSON
        payload = json.dumps({"files": files, "mainFile": main_file, "noiseModel": noise_model})
        
        def restrict_child():
            # Qiskit/Aer and NumPy reserve sizable virtual address ranges even
            # when their resident memory stays within the container's 1 GiB cap.
            resource.setrlimit(resource.RLIMIT_AS, (2 * 1024 * 1024 * 1024, 2 * 1024 * 1024 * 1024))
            resource.setrlimit(resource.RLIMIT_CPU, (12, 12))
            resource.setrlimit(resource.RLIMIT_FSIZE, (16 * 1024 * 1024, 16 * 1024 * 1024))
            resource.setrlimit(resource.RLIMIT_NOFILE, (32, 32))
            if os.geteuid() == 0:
                os.setgid(65534)
                os.setuid(65534)
        # The container's pids_limit is the process boundary. RLIMIT_NPROC can
        # reject exec after dropping to the shared nobody UID on Docker hosts.
        # Keep numerical libraries single-threaded so one simulation fits the
        # worker's process and memory budget.
        clean_env = {
            "PATH": "/usr/local/bin:/usr/bin:/bin",
            "HOME": "/tmp",
            "PYTHONIOENCODING": "utf-8",
            "OMP_NUM_THREADS": "1",
            "OPENBLAS_NUM_THREADS": "1",
            "MKL_NUM_THREADS": "1",
            "NUMEXPR_NUM_THREADS": "1",
        }
        process = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                                   env=clean_env, preexec_fn=restrict_child, close_fds=True, start_new_session=True)
        if status_callback:
            status_callback("Executing Qiskit Code...")
            
        stdout, stderr = process.communicate(input=payload, timeout=15)
        
        if process.returncode != 0:
            return {"error": "Execution failed:\n" + stderr, "errorType": "runtime"}
            
        # The sandbox_runner prints its results as a JSON string. Parse it back into a dictionary
        try:
            return json.loads(stdout)
        except json.JSONDecodeError:
            return {"error": "Failed to parse simulation output:\n" + stdout, "errorType": "system"}
            
    except subprocess.TimeoutExpired:
        try:
            os.killpg(process.pid, signal.SIGKILL)
            process.communicate()
            # communicate() closes the child pipes after termination.
        except Exception:
            pass
        return {"error": "Execution timed out (15s limit exceeded).", "errorType": "timeout"}
    except Exception as e:
        # Catch any other unexpected errors
        return {"error": str(e), "errorType": "system"}

# Function that gets called automatically whenever a new message arrives in the queue
def callback(ch, method, properties, body):
    # The message body is a JSON string. Parse it into a Python dictionary
    try:
        job = json.loads(body)
        if not isinstance(job, dict) or not isinstance(job.get('jobId'), str):
            raise ValueError('Malformed job payload')
    except (json.JSONDecodeError, ValueError):
        ch.basic_reject(delivery_tag=method.delivery_tag, requeue=False)
        return
    job_id = job.get('jobId')
    print(f"Received Qiskit job {job_id}")
    
    # Extract the files from the job
    code = job.get('code')
    noise_model = job.get('noiseModel', 'ideal')
    files = job.get('files', {'main.py': code})
    main_file = job.get('mainFile', 'main.py')
    
    def status_callback(status_msg):
        ch.basic_publish(exchange='', routing_key='job_statuses', body=json.dumps({"jobId": job_id, "status": status_msg}), properties=pika.BasicProperties(delivery_mode=2))
        
    # Run the simulation and get the results
    result = run_simulation(files, main_file, noise_model, status_callback)
    
    # Prepare the response package to send back to the API Gateway
    response = {
        "jobId": job_id,
        "result": result
    }
    
    # Ensure the 'job_results' queue exists
    ch.queue_declare(queue='job_results_dead', durable=True)
    ch.queue_declare(queue='job_results', durable=True, arguments={'x-queue-type': 'quorum', 'x-delivery-limit': 5, 'x-dead-letter-exchange': '', 'x-dead-letter-routing-key': 'job_results_dead'})
    ch.queue_declare(queue='job_statuses_dead', durable=True)
    ch.queue_declare(queue='job_statuses', durable=True, arguments={'x-queue-type': 'quorum', 'x-delivery-limit': 5, 'x-dead-letter-exchange': '', 'x-dead-letter-routing-key': 'job_statuses_dead'})
    # Publish the response package to the 'job_results' queue as a JSON string
    ch.basic_publish(exchange='', routing_key='job_results', body=json.dumps(response), properties=pika.BasicProperties(delivery_mode=2))
    
    print(f"Job {job_id} completed and result sent back.")
    # Acknowledge to RabbitMQ that we have successfully processed this message so it can be deleted
    ch.basic_ack(delivery_tag=method.delivery_tag)

# Main entry point of the script
def main():
    # Connect to RabbitMQ
    connection, channel = connect_queue()
    print('Simulation worker waiting for messages. To exit press CTRL+C')
    # Tell RabbitMQ to only send one message at a time to this worker
    channel.basic_qos(prefetch_count=1)
    # Set up the consumer: when a message arrives on 'quantum_jobs', call the 'callback' function
    channel.basic_consume(queue='quantum_jobs', on_message_callback=callback)
    try:
        # Start an infinite loop listening for messages
        channel.start_consuming()
    except KeyboardInterrupt:
        # If the user presses CTRL+C, gracefully stop listening
        channel.stop_consuming()
    # Close the connection when done
    connection.close()

if __name__ == '__main__':
    main()
